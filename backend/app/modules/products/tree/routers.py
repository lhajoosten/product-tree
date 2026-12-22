"""Read and update the product explorer within the workspace access boundary."""

from dataclasses import dataclass, field
from datetime import datetime
from typing import Annotated, Literal, assert_never
from uuid import UUID

from app.modules.authn.dependencies import (
    AuthenticationRequired,
    Browser,
    BrowserSessionContext,
    IdentityRoute,
    SessionToken,
)
from app.modules.authz.public import PermissionDenied
from app.modules.products.public import ProductNameTaken, StartRequirementsMissing, lock_product
from app.modules.products.tree import (
    acceptance,
    branch_associations,
    closure,
    descriptions,
    duplicating,
    execution,
    ideas,
    mapping,
    pull_request_associations,
    pull_request_intents,
    pull_request_operations,
    pull_requests,
    recovery,
    renaming,
    retirement,
    services,
    undo,
    versions,
)
from app.modules.products.tree.dependencies import (
    EditTree,
    OpenEditTree,
    OpenMemberWrite,
    OpenOwnerWrite,
    ReadTree,
    RecoveryAccess,
    open_member_write,
)
from app.modules.products.tree.exceptions import (
    AssignmentChanged,
    BacklogChanged,
    BlockerResolved,
    DescriptionChanged,
    EstimateChanged,
    EstimateRequired,
    ExecutionChanged,
    IdeaChanged,
    ImpactChanged,
    MoveChanged,
    NameChanged,
    NoteResolved,
    ReleaseBlocked,
    RestoreConflict,
    RestoreParent,
    SpecificationChanged,
    SprintChanged,
    SprintConflict,
    SprintNameTaken,
    UndoUnavailable,
)
from app.modules.products.tree.github_callback import CallbackInput, OpenOperation, complete
from app.modules.products.tree.github_confirmation import Choice, Confirmation, confirm
from app.modules.products.tree.github_connections import (
    AuthorizationChanged,
    AuthorizationReader,
    ConnectionChanged,
    ConnectionReader,
    disconnect,
    revoke,
)
from app.modules.products.tree.github_consent import (
    ConsentChanged,
    current_revisions,
    start,
    state_scope,
)
from app.modules.products.tree.github_oauth import Candidate, GitHubOAuth, authorization_url
from app.modules.products.tree.github_pending import discard, summaries
from app.modules.products.tree.github_secrets import GitHubSecretsUnavailable, configured_app
from app.modules.products.tree.github_transport import GitHubTransport as GitHubTransport
from app.modules.products.tree.github_transport import oauth_enabled
from app.modules.products.tree.github_transport import oauth_transport as oauth_transport
from app.modules.products.tree.schemas import (
    ArchiveIdea,
    BacklogSwap,
    BlockerMessage,
    CloseSprint,
    Duplicate,
    EditIdea,
    EditRelease,
    EditSprint,
    EpicDescription,
    EstimateEdit,
    Execution,
    ExecutionEdit,
    FeatureDescription,
    GoalEdit,
    Idea,
    IdeaInput,
    Impact,
    Item,
    MoveFeature,
    MovePbi,
    MoveTask,
    NewEpic,
    NewFeature,
    NewNote,
    NewPbi,
    NewRelease,
    NewSprint,
    ObjectiveEdit,
    PlanEpic,
    PlanFeature,
    PriorityOrder,
    ProductDescription,
    RecoveryEntry,
    RefineLink,
    RefineNew,
    ReleaseAssessment,
    ReleaseAssignment,
    ReleaseReview,
    RenameItem,
    RenameTask,
    Retire,
    RetirementTarget,
    RevisionSummary,
    SetBackground,
    SetIcon,
    SiblingOrder,
    Specification,
    SpecificationEdit,
    SprintAssignment,
    SprintSummary,
    SprintTransfer,
    StartSprint,
    TaskEdit,
    TreeChange,
    TreeSnapshot,
)
from app.modules.workspaces.public import WorkspaceResourceNotFound
from app.platform.exceptions import ApplicationException, raises
from app.platform.http.database import RequestDatabase
from app.platform.http.observability import operation
from fastapi import APIRouter, Depends, Path, Query, Request, Response
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, ConfigDict, Field, SecretStr


def recovery_router() -> APIRouter:
    """Workspace access remains reachable even with no visible products."""
    router = APIRouter(
        prefix="/workspaces/{workspace_id}/recovery", tags=["Products"], route_class=IdentityRoute
    )

    @router.get("", dependencies=[operation("workspace.recovery")])
    async def workspace_recovery(op: RecoveryAccess) -> list[RecoveryEntry]:
        """Only show independently accessible recoveries."""
        return retirement.entries(await recovery.visible(op))

    @router.put("/{record_id}", status_code=204, dependencies=[operation("workspace.restore")])
    @raises(WorkspaceResourceNotFound, RestoreConflict, RestoreParent, ReleaseBlocked)
    async def restore_workspace_item(record_id: UUID, op: RecoveryAccess) -> None:
        """Recheck visibility and lock the current product before restoring."""
        await recovery.restore_visible(op, record_id)

    return router


def tree_router() -> APIRouter:
    """Build fresh route contracts for each application."""
    router = APIRouter(
        prefix="/workspaces/{workspace_id}/products/{product_id}/tree",
        tags=["Products"],
        route_class=IdentityRoute,
    )

    @router.post(
        "/ideas",
        status_code=201,
        dependencies=[operation("tree.idea.capture")],
        operation_id="captureIdea",
    )
    @raises(WorkspaceResourceNotFound)
    async def capture_idea(body: IdeaInput, tree: EditTree) -> Idea:
        """Capture a thought without a parent or a rank."""
        row = await ideas.capture(tree, body)
        return Idea.model_validate(row)

    @router.get(
        "/ideas/{idea_id}",
        dependencies=[operation("tree.idea.history")],
        operation_id="ideaHistory",
    )
    @raises(WorkspaceResourceNotFound)
    async def idea_history(idea_id: UUID, tree: ReadTree) -> list[Idea]:
        """Read an idea and the changes that led to it."""
        return [Idea.model_validate(row) for row in await tree.idea_history(idea_id)]

    @router.put(
        "/ideas/{idea_id}/refinement",
        operation_id="refineIdea",
        dependencies=[operation("tree.idea.refine")],
    )
    @raises(WorkspaceResourceNotFound, IdeaChanged, SpecificationChanged)
    async def refine_idea(idea_id: UUID, body: RefineNew | RefineLink, tree: EditTree) -> Idea:
        """Create or link a single PBI in this product."""
        return Idea.model_validate(await ideas.refine(tree, idea_id, body))

    @router.put(
        "/ideas/{idea_id}", dependencies=[operation("tree.idea.change")], operation_id="changeIdea"
    )
    @raises(WorkspaceResourceNotFound, IdeaChanged)
    async def change_idea(idea_id: UUID, body: EditIdea | ArchiveIdea, tree: EditTree) -> Idea:
        """Only archived ideas may be restored."""
        row = await ideas.change(tree, idea_id, body)
        return Idea.model_validate(row)

    @router.get(
        "",
        dependencies=[operation("tree.read")],
    )
    @raises(WorkspaceResourceNotFound)
    async def read_tree(tree: ReadTree) -> TreeSnapshot:
        """Read the authorized product's structure and release membership."""
        return mapping.snapshot(tree.product, await tree.snapshot())

    @router.post(
        "",
        dependencies=[operation("tree.change")],
    )
    @raises(WorkspaceResourceNotFound)
    async def change_tree(body: TreeChange, tree: EditTree) -> Item:
        """Change one branch atomically and return the affected identity."""
        match body:
            case SetBackground():
                await tree.change_background(body.background)
                return Item.model_validate(tree.product)
            case SetIcon():
                await tree.change_icon(body.icon)
                return Item.model_validate(tree.product)
            case NewRelease():
                row = await services.create_release(tree, body.name)
            case NewEpic():
                row = await services.create_epic(tree, body.name, body.release_id)
            case NewFeature():
                row = await services.create_feature(tree, body.name, body.epic_id, body.release_id)
            case NewPbi():
                row = await services.create_pbi(tree, body.name, body.feature_id, body.release_id)
            case PlanEpic():
                row = await services.plan_epic(tree, body.epic_id, body.release_id)
            case PlanFeature():
                row = await services.plan_feature(tree, body.feature_id, body.release_id)
            case _:
                assert_never(body)
        return Item.model_validate(row)

    @router.post("/impact", dependencies=[operation("tree.impact")])
    @raises(WorkspaceResourceNotFound, PermissionDenied)
    async def review_impact(body: RetirementTarget, tree: EditTree) -> Impact:
        """Review the effect before archiving a branch."""
        return await retirement.preview(tree, body)

    @router.put("/retire", dependencies=[operation("tree.retire")])
    @raises(
        WorkspaceResourceNotFound,
        ImpactChanged,
        PermissionDenied,
        MoveChanged,
        AssignmentChanged,
        SprintConflict,
    )
    async def retire_item(response: Response, body: Retire, tree: EditTree) -> RecoveryEntry:
        """Recheck the reviewed branch under the same product lock."""
        entry, token = await undo.retire(tree, body)
        if token:
            response.headers["X-Undo-Id"] = token
        return entry

    @router.get("/recovery", dependencies=[operation("tree.recovery")])
    @raises(WorkspaceResourceNotFound)
    async def recovery_items(tree: EditTree) -> list[RecoveryEntry]:
        """List retired branches only for people allowed to manage them."""
        return retirement.entries(await tree.recoverable())

    @router.put("/recovery/{record_id}", status_code=204, dependencies=[operation("tree.restore")])
    @raises(WorkspaceResourceNotFound, RestoreConflict, RestoreParent)
    async def restore_item(record_id: UUID, tree: EditTree) -> None:
        """Restore only the original retirement group."""
        await recovery.restore(tree, record_id)

    @router.post("/duplicate", dependencies=[operation("tree.duplicate")])
    @raises(WorkspaceResourceNotFound, NameChanged, SpecificationChanged, SprintNameTaken)
    async def duplicate_item(body: Duplicate, tree: EditTree) -> Item:
        """Create an independent item with descriptive details only."""
        return Item.model_validate(await duplicating.duplicate(tree, body))

    @router.post("/undo/{token}", status_code=204, dependencies=[operation("tree.undo")])
    @raises(
        WorkspaceResourceNotFound,
        RestoreConflict,
        RestoreParent,
        BacklogChanged,
        MoveChanged,
        UndoUnavailable,
        ReleaseBlocked,
    )
    async def undo_change(product_id: UUID, token: UUID, op: RecoveryAccess) -> None:
        """Reverse one recent eligible change made by this actor."""
        await undo.reverse(op, product_id, token)

    @router.put("/order", status_code=204, dependencies=[operation("tree.order")])
    @raises(WorkspaceResourceNotFound, BacklogChanged)
    async def order_items(
        response: Response, body: PriorityOrder | SiblingOrder, tree: EditTree
    ) -> None:
        """Reposition within visible slots of one reviewed sequence."""
        response.headers["X-Undo-Id"] = await undo.reorder(tree, body)

    @router.put("/move", status_code=204, dependencies=[operation("tree.move")])
    @raises(WorkspaceResourceNotFound, MoveChanged)
    async def move_item(
        response: Response, body: MoveFeature | MovePbi | MoveTask, tree: EditTree
    ) -> None:
        """Change one structural parent inside the locked product."""
        response.headers["X-Undo-Id"] = await undo.move(tree, body)

    @router.put("/objective", status_code=204, dependencies=[operation("tree.objective")])
    @raises(WorkspaceResourceNotFound, DescriptionChanged)
    async def edit_objective(body: ObjectiveEdit, tree: EditTree) -> None:
        """Save the product's objective and purpose atomically."""
        await descriptions.update_objective(tree, body)

    @router.post(
        "/pbis/{pbi_id}/tasks/{task_id}/blockers",
        status_code=204,
        dependencies=[operation("tree.blocker")],
    )
    @raises(WorkspaceResourceNotFound)
    async def record_blocker(
        pbi_id: UUID, task_id: UUID, body: BlockerMessage, tree: EditTree
    ) -> None:
        """Report a task blocker without introducing a lifecycle transition."""
        await tree.add_blocker(pbi_id, task_id, body.text)

    @router.put(
        "/pbis/{pbi_id}/tasks/{task_id}/blockers/{blocker_id}/resolution",
        status_code=204,
        dependencies=[operation("tree.blocker.resolve")],
    )
    @raises(WorkspaceResourceNotFound, BlockerResolved)
    async def resolve_blocker(
        pbi_id: UUID, task_id: UUID, blocker_id: UUID, body: BlockerMessage, tree: EditTree
    ) -> None:
        """Resolve once and retain the original context."""
        await tree.resolve_blocker(pbi_id, task_id, blocker_id, body.text)

    @router.post("/notes", status_code=204, dependencies=[operation("tree.note")])
    @raises(WorkspaceResourceNotFound)
    async def record_note(body: NewNote, tree: EditTree) -> None:
        """Ask a question on an epic or record a decision on a feature."""
        await tree.add_note(body.kind, body.id, body.text)

    @router.put(
        "/notes/{note_id}/resolution",
        status_code=204,
        dependencies=[operation("tree.note.resolve")],
    )
    @raises(WorkspaceResourceNotFound, NoteResolved)
    async def resolve_note(note_id: UUID, tree: EditTree) -> None:
        """Keep the original entry and record its resolution once."""
        await tree.resolve_note(note_id)

    @router.put("/description", status_code=204, dependencies=[operation("tree.description")])
    @raises(WorkspaceResourceNotFound, DescriptionChanged)
    async def describe_item(
        body: ProductDescription | EpicDescription | FeatureDescription, tree: EditTree
    ) -> None:
        """Save a single optional field at its own level."""
        await descriptions.update(tree, body)

    @router.put("/name", status_code=204, dependencies=[operation("tree.rename")])
    @raises(
        WorkspaceResourceNotFound,
        NameChanged,
        ProductNameTaken,
        SprintNameTaken,
        SpecificationChanged,
    )
    async def rename_item(body: RenameItem | RenameTask, tree: EditTree) -> None:
        """Rename an editable item in place."""
        await renaming.rename(tree, body)

    @router.put(
        "/pbis/{pbi_id}/release",
        status_code=204,
        dependencies=[operation("tree.assign_release")],
    )
    @raises(WorkspaceResourceNotFound, AssignmentChanged)
    async def reschedule_pbi(
        pbi_id: UUID,
        body: ReleaseAssignment,
        tree: EditTree,
    ) -> None:
        """Update only the current planning assignment and its destination scope."""
        await services.assign_release(tree, pbi_id, body.expected_release_id, body.release_id)

    @router.put(
        "/backlog",
        status_code=204,
        dependencies=[operation("tree.reorder")],
    )
    @raises(WorkspaceResourceNotFound, BacklogChanged)
    async def reorder_backlog(response: Response, body: BacklogSwap, tree: EditTree) -> None:
        """Swap two product backlog positions, preserving scheduling and ownership."""
        response.headers["X-Undo-Id"] = await undo.swap(tree, body)

    @router.get(
        "/pbis/{pbi_id}/specification",
        dependencies=[operation("tree.specification")],
    )
    @raises(WorkspaceResourceNotFound)
    async def get_specification(pbi_id: UUID, tree: ReadTree) -> Specification:
        """Read the PBI's draft, criteria and optional tasks."""
        return mapping.specification(await tree.read_specification(pbi_id))

    @router.get(
        "/pbis/{pbi_id}/specification/versions",
        dependencies=[operation("tree.versions")],
        operation_id="specificationVersions",
    )
    @raises(WorkspaceResourceNotFound)
    async def versions_index(pbi_id: UUID, tree: ReadTree) -> list[RevisionSummary]:
        """List only versions actually recorded, newest first."""
        return [RevisionSummary.model_validate(row) for row in await tree.version_index(pbi_id)]

    @router.get(
        "/pbis/{pbi_id}/specification/versions/{revision}",
        dependencies=[operation("tree.version")],
        operation_id="specificationVersion",
    )
    @raises(WorkspaceResourceNotFound)
    async def version_detail(
        pbi_id: UUID, revision: Annotated[int, Path(ge=1, le=2147483647)], tree: ReadTree
    ) -> Specification:
        """Inspect the saved content of an accessible PBI."""
        return Specification.model_validate(
            await versions.read(tree, pbi_id, revision), from_attributes=True
        )

    @router.put(
        "/pbis/{pbi_id}/specification",
        dependencies=[operation("tree.edit_specification")],
    )
    @raises(WorkspaceResourceNotFound, SpecificationChanged)
    async def edit_specification(
        pbi_id: UUID, body: SpecificationEdit | TaskEdit | GoalEdit, tree: EditTree
    ) -> Specification:
        """Edit the specification or one task at the reviewed revision."""
        rows = await services.save_specification(
            tree, pbi_id, body.revision, mapping.specification_change(body)
        )
        return mapping.specification(rows)

    @router.post(
        "/sprints",
        dependencies=[operation("tree.create_sprint")],
    )
    @raises(WorkspaceResourceNotFound, SprintNameTaken)
    async def plan_sprint(body: NewSprint, tree: EditTree) -> SprintSummary:
        """Create an empty sprint for this product."""
        return SprintSummary.model_validate(await services.create_sprint(tree, body.name))

    @router.get(
        "/releases/{release_id}/acceptance",
        operation_id="releaseAssessment",
        dependencies=[operation("tree.release.assess")],
    )
    @raises(WorkspaceResourceNotFound)
    async def release_assessment(release_id: UUID, tree: ReadTree) -> ReleaseAssessment:
        """Return verified decisions for the exact release, when available."""
        return await acceptance.assess(tree, release_id)

    @router.post(
        "/releases/{release_id}/acceptance",
        operation_id="acceptRelease",
        status_code=204,
        dependencies=[operation("tree.release.accept")],
    )
    @raises(WorkspaceResourceNotFound, PermissionDenied, ReleaseBlocked)
    async def accept_release(release_id: UUID, body: ReleaseReview, tree: EditTree) -> None:
        """Recheck the Owner and verified records before freezing the reviewed scope."""
        await acceptance.accept(tree, release_id, body)

    @router.put(
        "/releases/{release_id}",
        operation_id="updateRelease",
        status_code=204,
        dependencies=[operation("tree.release.update")],
    )
    @raises(WorkspaceResourceNotFound, DescriptionChanged)
    async def update_release(release_id: UUID, body: EditRelease, tree: EditTree) -> None:
        """Edit a release promise and target together."""
        release = await services.reviewed_release(tree, release_id, body.version)
        release.promise = body.promise
        release.target_date = body.target_date
        release.version += 1

    @router.put(
        "/sprints/{sprint_id}",
        operation_id="updateSprint",
        status_code=204,
        dependencies=[operation("tree.sprint.update")],
    )
    @raises(WorkspaceResourceNotFound, SprintChanged, SprintConflict, EstimateRequired)
    async def update_sprint(
        sprint_id: UUID, body: EditSprint | StartSprint | CloseSprint, tree: EditTree
    ) -> None:
        """Edit, start or close the reviewed sprint."""
        plan = await services.reviewed_sprint(tree, sprint_id, body.version)
        if isinstance(body, CloseSprint):
            await closure.close(tree, plan, body)
        elif isinstance(body, StartSprint):
            await services.start_sprint(tree, plan)
        else:
            plan.goal = body.goal
            plan.start_date = body.start_date
            plan.end_date = body.end_date
            plan.capacity_minutes = body.capacity_minutes
        plan.version += 1

    @router.put(
        "/pbis/{pbi_id}/sprint",
        status_code=204,
        dependencies=[operation("tree.assign_sprint")],
    )
    @raises(WorkspaceResourceNotFound, SprintConflict, EstimateRequired)
    async def plan_pbi(pbi_id: UUID, body: SprintAssignment, tree: EditTree) -> None:
        """Include or remove one PBI without changing release or backlog position."""
        await services.assign_sprint(tree, pbi_id, body.sprint_id, body.included)

    @router.put(
        "/pbis/{pbi_id}/sprint/transfer",
        status_code=204,
        dependencies=[operation("tree.transfer_sprint")],
    )
    @raises(WorkspaceResourceNotFound, SprintConflict, EstimateRequired)
    async def transfer_pbi(pbi_id: UUID, body: SprintTransfer, tree: EditTree) -> None:
        """Move one PBI from its reviewed sprint without an unassigned interval."""
        await services.transfer_sprint(tree, pbi_id, body.source_id, body.destination_id)

    @router.put(
        "/pbis/{pbi_id}/estimate", status_code=204, dependencies=[operation("tree.estimate")]
    )
    @raises(WorkspaceResourceNotFound, EstimateChanged)
    async def estimate_pbi(pbi_id: UUID, body: EstimateEdit, tree: EditTree) -> None:
        """Set or clear a reviewed PBI effort estimate in whole minutes."""
        await services.estimate_pbi(tree, pbi_id, body.expected_minutes, body.estimate_minutes)

    @router.get("/pbis/{pbi_id}/pull-request", dependencies=[operation("tree.pull_request.lookup")])
    @raises(
        WorkspaceResourceNotFound,
        pull_requests.InvalidPullRequestUrl,
        pull_requests.ProviderUnavailable,
    )
    async def lookup_pull_request(
        pbi_id: UUID,
        tree: ReadTree,
        provider: pull_requests.PullRequestProvider,
        url: Annotated[
            str,
            Query(
                max_length=512,
                pattern=r"^https://github\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+/pull/[1-9][0-9]*$",
            ),
        ],
        task_id: UUID | None = None,
    ) -> pull_requests.PullRequestView:
        """Read an existing PR only through a currently authorized provider."""
        return await pull_requests.lookup(tree, pbi_id, task_id, url, provider)

    @router.get(
        "/pbis/{pbi_id}/pull-request/associations",
        dependencies=[operation("tree.pull_request.associations")],
    )
    @raises(
        WorkspaceResourceNotFound,
        pull_requests.InvalidPullRequestUrl,
        pull_requests.ProviderUnavailable,
    )
    async def list_pull_request_associations(
        pbi_id: UUID,
        tree: ReadTree,
        provider: pull_requests.PullRequestProvider,
        query: Annotated[pull_request_associations.AssociationQuery, Query()],
    ) -> pull_request_associations.AssociationList:
        """Find visible work for an authorized PR and optional head branch."""
        return await pull_request_associations.list_associations(tree, pbi_id, query, provider)

    @router.put(
        "/pbis/{pbi_id}/pull-request/associations",
        status_code=204,
        dependencies=[operation("tree.pull_request.associate")],
    )
    @raises(
        WorkspaceResourceNotFound,
        PermissionDenied,
        pull_requests.InvalidPullRequestUrl,
        pull_requests.ProviderUnavailable,
        ReleaseBlocked,
    )
    async def put_pull_request_association(
        pbi_id: UUID,
        body: pull_request_associations.AssociationChange,
        tree: EditTree,
        provider: pull_requests.PullRequestProvider,
    ) -> None:
        """Create or update one relationship after authorization."""
        await pull_request_associations.change_association(
            tree, pbi_id, body, provider, remove=False
        )

    @router.delete(
        "/pbis/{pbi_id}/pull-request/associations",
        status_code=204,
        dependencies=[operation("tree.pull_request.disassociate")],
    )
    @raises(
        WorkspaceResourceNotFound,
        PermissionDenied,
        pull_requests.InvalidPullRequestUrl,
        pull_requests.ProviderUnavailable,
        pull_request_associations.AssociationChanged,
        ReleaseBlocked,
    )
    async def delete_pull_request_association(
        pbi_id: UUID,
        body: pull_request_associations.AssociationChange,
        tree: EditTree,
        provider: pull_requests.PullRequestProvider,
    ) -> None:
        """Remove only the specified relationship after authorization."""
        await pull_request_associations.change_association(
            tree, pbi_id, body, provider, remove=True
        )

    @router.get("/pbis/{pbi_id}/branch/links", dependencies=[operation("tree.branch.saved")])
    @raises(WorkspaceResourceNotFound, pull_requests.ProviderUnavailable)
    async def saved_branches(
        pbi_id: UUID,
        tree: ReadTree,
        provider: branch_associations.BranchProvider,
        task_id: UUID | None = None,
    ) -> list[branch_associations.SavedBranch]:
        """List saved snapshots for this work item and selected repository."""
        return await branch_associations.saved(tree, pbi_id, task_id, provider)

    @router.get("/pbis/{pbi_id}/branch", dependencies=[operation("tree.branch.lookup")])
    @raises(
        WorkspaceResourceNotFound,
        branch_associations.InvalidBranch,
        pull_requests.ProviderUnavailable,
    )
    async def lookup_branch(
        pbi_id: UUID,
        tree: ReadTree,
        provider: branch_associations.BranchProvider,
        ref: Annotated[str, Query(min_length=1, max_length=255)],
        task_id: UUID | None = None,
    ) -> branch_associations.BranchView:
        """Review an exact branch and its work links."""
        return await branch_associations.view(tree, pbi_id, task_id, ref, provider)

    @router.put(
        "/pbis/{pbi_id}/branch", status_code=204, dependencies=[operation("tree.branch.associate")]
    )
    @raises(
        WorkspaceResourceNotFound,
        PermissionDenied,
        branch_associations.InvalidBranch,
        branch_associations.BranchChanged,
        pull_requests.ProviderUnavailable,
        ReleaseBlocked,
    )
    async def put_branch(
        pbi_id: UUID,
        body: branch_associations.BranchChange,
        tree: EditTree,
        provider: branch_associations.BranchProvider,
    ) -> None:
        """Link a reviewed branch to this work item."""
        await branch_associations.change(tree, pbi_id, body, provider, remove=False)

    @router.delete(
        "/pbis/{pbi_id}/branch",
        status_code=204,
        dependencies=[operation("tree.branch.disassociate")],
    )
    @raises(
        WorkspaceResourceNotFound,
        PermissionDenied,
        branch_associations.InvalidBranch,
        branch_associations.BranchChanged,
        pull_requests.ProviderUnavailable,
        ReleaseBlocked,
    )
    async def delete_branch(
        pbi_id: UUID,
        body: branch_associations.BranchChange,
        tree: EditTree,
        provider: branch_associations.BranchProvider,
    ) -> None:
        """Remove one reviewed work link."""
        await branch_associations.change(tree, pbi_id, body, provider, remove=True)

    @router.post(
        "/pbis/{pbi_id}/pull-request/intents", dependencies=[operation("tree.pr_intent.create")]
    )
    @raises(
        WorkspaceResourceNotFound,
        PermissionDenied,
        branch_associations.InvalidBranch,
        pull_request_intents.IntentConflict,
        pull_requests.ProviderUnavailable,
        ReleaseBlocked,
    )
    async def create_pr_intent(
        pbi_id: UUID,
        body: pull_request_intents.IntentRequest,
        tree: EditTree,
        provider: branch_associations.BranchProvider,
        writer: pull_request_operations.PullRequestWriter,
    ) -> pull_request_intents.IntentView:
        """Record a reviewed proposal without creating a provider pull request."""
        return await pull_request_intents.create(tree, pbi_id, body, provider, writer)

    @router.get(
        "/pbis/{pbi_id}/pull-request/intents/{intent_id}",
        dependencies=[operation("tree.pr_intent.status")],
    )
    @raises(WorkspaceResourceNotFound, PermissionDenied, ReleaseBlocked)
    async def get_pr_intent_status(
        pbi_id: UUID,
        intent_id: UUID,
        tree: EditTree,
        writer: pull_request_operations.PullRequestWriter,
    ) -> pull_request_operations.IntentStatus:
        """Read the caller's saved request and operation without provider calls."""
        return await pull_request_operations.status(
            tree, pbi_id, intent_id, creation_available=writer is not None
        )

    @router.post(
        "/pbis/{pbi_id}/pull-request/intents/{intent_id}/preflight",
        dependencies=[operation("tree.pr_intent.preflight")],
    )
    @raises(
        WorkspaceResourceNotFound,
        PermissionDenied,
        pull_requests.ProviderUnavailable,
        ReleaseBlocked,
    )
    async def preflight_pr_intent(
        pbi_id: UUID,
        intent_id: UUID,
        tree: EditTree,
        provider: branch_associations.BranchProvider,
    ) -> pull_request_intents.Preflight:
        """Revalidate a stored proposal and return a point-in-time preview."""
        return await pull_request_intents.preflight(tree, pbi_id, intent_id, provider)

    @router.post(
        "/pbis/{pbi_id}/pull-request/intents/{intent_id}/cancel",
        dependencies=[operation("tree.pr_intent.cancel")],
    )
    @raises(
        WorkspaceResourceNotFound,
        PermissionDenied,
        pull_request_intents.IntentConflict,
        ReleaseBlocked,
    )
    async def cancel_pr_intent(
        pbi_id: UUID,
        intent_id: UUID,
        tree: EditTree,
    ) -> pull_request_intents.IntentView:
        """Cancel a stored proposal."""
        return await pull_request_intents.cancel(tree, pbi_id, intent_id)

    @router.post(
        "/pbis/{pbi_id}/pull-request/intents/{intent_id}/confirm",
        dependencies=[operation("tree.pr_intent.confirm")],
    )
    @raises(
        WorkspaceResourceNotFound,
        PermissionDenied,
        pull_requests.ProviderUnavailable,
        pull_request_operations.OperationConflict,
        ReleaseBlocked,
    )
    async def confirm_pr_intent(
        pbi_id: UUID,
        intent_id: UUID,
        body: pull_request_operations.Confirmation,
        open_tree: OpenEditTree,
        writer: pull_request_operations.PullRequestWriter,
    ) -> pull_request_operations.OperationView:
        """Attempt a confirmed proposal at most once."""
        return await pull_request_operations.confirm(open_tree, pbi_id, intent_id, writer)

    @router.post(
        "/pbis/{pbi_id}/pull-request/intents/{intent_id}/reconcile",
        dependencies=[operation("tree.pr_intent.reconcile")],
    )
    @raises(
        WorkspaceResourceNotFound,
        PermissionDenied,
        pull_requests.ProviderUnavailable,
        pull_request_operations.OperationConflict,
        ReleaseBlocked,
    )
    async def reconcile_pr_intent(
        pbi_id: UUID,
        intent_id: UUID,
        body: pull_request_operations.Selection,
        open_tree: OpenEditTree,
        writer: pull_request_operations.PullRequestWriter,
    ) -> pull_request_operations.OperationView:
        """Explicitly select an exact candidate after an uncertain outcome."""
        return await pull_request_operations.reconcile(open_tree, pbi_id, intent_id, body, writer)

    @router.get("/pbis/{pbi_id}/execution", dependencies=[operation("tree.execution")])
    @raises(WorkspaceResourceNotFound)
    async def get_execution(pbi_id: UUID, tree: ReadTree) -> Execution:
        """Resolve current progress, available actions and history."""
        return mapping.execution_view(await execution.progress(tree, pbi_id))

    @router.post("/pbis/{pbi_id}/execution", dependencies=[operation("tree.execute")])
    @raises(WorkspaceResourceNotFound, PermissionDenied, StartRequirementsMissing, ExecutionChanged)
    async def change_execution(pbi_id: UUID, body: ExecutionEdit, tree: EditTree) -> Execution:
        """Record one decision on the reviewed work."""
        change = execution.Change(
            body.version, body.spec_revision, body.task_id, body.action, body.reason
        )
        return mapping.execution_view(await execution.apply(tree, pbi_id, change))

    return router


CALLBACK_PATH = "/api/github/oauth/callback"
RETURN_PATH = "/"
type GitHubConsentFlow = Literal["select_repository", "authorize_user"]


class StartConsent(BaseModel):
    """Only action and reviewed revisions come from the browser."""

    model_config = ConfigDict(extra="forbid")
    action: GitHubConsentFlow
    connection_revision: UUID | None
    authorization_revision: UUID | None


class Revisions(BaseModel):
    """Current values to review before initiating consent."""

    connection_revision: UUID | None
    authorization_revision: UUID | None


class AuthorizationStart(BaseModel):
    """URL for user-directed authorization; no token is returned."""

    authorization_url: str
    expires_at: datetime


class RepositoryCandidate(BaseModel):
    """Provider-verified repository available to this GitHub identity."""

    model_config = ConfigDict(extra="forbid")
    installation_id: int = Field(strict=True, gt=0, lt=2**63)
    repository_id: int = Field(strict=True, gt=0, lt=2**63)
    owner: str = Field(min_length=1, max_length=100)
    repository: str = Field(min_length=1, max_length=100)


class PendingConsent(BaseModel):
    """Review data without credential material."""

    id: UUID
    action: GitHubConsentFlow
    expires_at: datetime
    state: Literal["ready", "stale"]
    confirmation_available: bool
    connection_revision: UUID | None
    authorization_revision: UUID | None
    user_id: int | None
    login: str | None
    candidates: list[RepositoryCandidate]


def get_oauth(request: Request) -> GitHubOAuth | None:
    """Return only this application's explicitly enabled private transport."""
    transport = getattr(request.state, "github_transport", None)
    if not oauth_enabled() or not isinstance(transport, GitHubTransport):
        return None
    if transport.client.is_closed:
        return None
    return GitHubOAuth(transport.client)


type OAuth = Annotated[GitHubOAuth | None, Depends(get_oauth)]


def _token(token: str | None) -> SecretStr:
    if token is None:
        raise AuthenticationRequired()
    return SecretStr(token)


class GitHubConnectionStatus(BaseModel):
    """Selected repository details visible to workspace members."""

    owner: str
    repository: str
    repository_id: int
    installation_id: int
    revision: UUID


class GitHubAuthorizationStatus(BaseModel):
    """Only the current member's local authorization."""

    github_user_id: int
    revision: UUID


class GitHubStatus(BaseModel):
    """Local state and whether the consent transport is available."""

    available: bool
    connection: GitHubConnectionStatus | None
    authorization: GitHubAuthorizationStatus | None


class GitHubRevision(BaseModel):
    """The local revision the member reviewed."""

    model_config = ConfigDict(extra="forbid")
    revision: UUID


class ConfirmCandidate(BaseModel):
    """Exact identity, repository and revisions the user reviewed."""

    model_config = ConfigDict(extra="forbid")
    user_id: int = Field(strict=True, gt=0, lt=2**63)
    login: str = Field(min_length=1, max_length=100)
    candidate: RepositoryCandidate
    connection_revision: UUID | None
    authorization_revision: UUID | None


@dataclass(frozen=True)
class ConfirmAccess:
    """Private, permission-aware providers for the confirmation phases."""

    member: OpenOperation
    owner: OpenOperation
    token: SecretStr = field(repr=False)
    oauth: GitHubOAuth = field(repr=False)


@raises(AuthenticationRequired, GitHubSecretsUnavailable)
async def _confirm_access(
    member: OpenMemberWrite, owner: OpenOwnerWrite, token: SessionToken, oauth: OAuth
) -> ConfirmAccess:
    if oauth is None:
        raise GitHubSecretsUnavailable()
    return ConfirmAccess(member, owner, _token(token), oauth)


type ConfirmationAccess = Annotated[ConfirmAccess, Depends(_confirm_access)]


def _return(origin: str) -> RedirectResponse:
    return RedirectResponse(
        origin + RETURN_PATH,
        status_code=303,
        headers={"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"},
    )


async def _github_status(product_id: UUID, open_op: OpenMemberWrite, oauth: OAuth) -> GitHubStatus:
    """Read only scoped local state and current transport availability."""
    async with open_op() as op:
        await lock_product(op, product_id, read=True)
        workspace, account = op.access.workspace_id, op.access.account_id
        connection = await ConnectionReader(op, product_id).current(workspace, product_id)
        authorization = await AuthorizationReader(op, product_id).current(
            account, workspace, product_id
        )
    available = oauth is not None
    if available:
        try:
            configured_app()
        except GitHubSecretsUnavailable:
            available = False
    return GitHubStatus(
        available=available,
        connection=GitHubConnectionStatus(
            owner=connection.owner,
            repository=connection.repository,
            repository_id=connection.repository_id,
            installation_id=connection.installation_id,
            revision=connection.revision,
        )
        if connection
        else None,
        authorization=GitHubAuthorizationStatus(
            github_user_id=authorization.github_user_id, revision=authorization.revision
        )
        if authorization
        else None,
    )


def _github_connection_routes(router: APIRouter, prefix: str) -> None:
    """Register local connection status and disconnection operations."""

    @router.get(prefix + "/connection", dependencies=[operation("github.connection.read")])
    @raises(WorkspaceResourceNotFound)
    async def github_status(
        product_id: UUID, open_op: OpenMemberWrite, oauth: OAuth
    ) -> GitHubStatus:
        return await _github_status(product_id, open_op, oauth)

    @router.post(
        prefix + "/connection/disconnect",
        status_code=204,
        dependencies=[operation("github.connection.disconnect")],
    )
    @raises(PermissionDenied, WorkspaceResourceNotFound, ConnectionChanged)
    async def disconnect_github(
        product_id: UUID, body: GitHubRevision, open_op: OpenOwnerWrite
    ) -> None:
        async with open_op() as op:
            await disconnect(op, product_id, body.revision)

    @router.post(
        prefix + "/authorization/disconnect",
        status_code=204,
        dependencies=[operation("github.authorization.disconnect")],
    )
    @raises(WorkspaceResourceNotFound, AuthorizationChanged)
    async def disconnect_github_authorization(
        product_id: UUID, body: GitHubRevision, open_op: OpenMemberWrite
    ) -> None:
        async with open_op() as op:
            await revoke(op, product_id, body.revision)


def github_router() -> APIRouter:
    """Create private routes; provider requests require an injected adapter."""
    router = APIRouter(tags=["GitHub"], route_class=IdentityRoute)
    prefix = "/workspaces/{workspace_id}/products/{product_id}/github"

    _github_connection_routes(router, prefix)

    @router.get(
        prefix + "/consents/revisions", dependencies=[operation("github.consent.revisions")]
    )
    @raises(PermissionDenied, WorkspaceResourceNotFound, ConsentChanged, GitHubSecretsUnavailable)
    async def revisions(
        product_id: UUID, action: GitHubConsentFlow, open_op: OpenMemberWrite
    ) -> Revisions:
        async with open_op() as op:
            connection, authorization = await current_revisions(op, product_id, action)
        return Revisions(connection_revision=connection, authorization_revision=authorization)

    @router.post(prefix + "/consents", dependencies=[operation("github.consent.start")])
    @raises(
        AuthenticationRequired,
        PermissionDenied,
        WorkspaceResourceNotFound,
        ConsentChanged,
        GitHubSecretsUnavailable,
    )
    async def begin(
        product_id: UUID,
        body: StartConsent,
        open_op: OpenMemberWrite,
        browser: BrowserSessionContext,
        oauth: OAuth,
    ) -> AuthorizationStart:
        if oauth is None:
            raise GitHubSecretsUnavailable()
        _, client_id = configured_app()
        async with open_op() as op:
            issued = await start(
                op,
                product_id,
                _token(browser.token),
                body.action,
                (body.connection_revision, body.authorization_revision),
            )
        url = authorization_url(
            client_id, browser.config.origin + CALLBACK_PATH, issued.state, issued.challenge
        )
        return AuthorizationStart(authorization_url=url, expires_at=issued.expires_at)

    @router.get(prefix + "/consents/pending", dependencies=[operation("github.consent.pending")])
    @raises(
        AuthenticationRequired, WorkspaceResourceNotFound, ConsentChanged, GitHubSecretsUnavailable
    )
    async def pending(
        product_id: UUID, open_op: OpenMemberWrite, token: SessionToken, oauth: OAuth
    ) -> list[PendingConsent]:
        async with open_op() as op:
            rows = await summaries(op, product_id, _token(token))
        return [
            PendingConsent(
                id=row.id,
                action=row.action,
                expires_at=row.expires_at,
                state=row.state,
                confirmation_available=oauth is not None and row.state == "ready",
                connection_revision=row.connection_revision,
                authorization_revision=row.authorization_revision,
                user_id=row.user_id,
                login=row.login,
                candidates=[
                    RepositoryCandidate(
                        installation_id=c.installation_id,
                        repository_id=c.repository_id,
                        owner=c.owner,
                        repository=c.repository,
                    )
                    for c in row.candidates
                ],
            )
            for row in rows
        ]

    @router.post(
        prefix + "/consents/pending/{pending_id}/confirm",
        status_code=204,
        dependencies=[operation("github.consent.confirm")],
    )
    @raises(
        AuthenticationRequired,
        PermissionDenied,
        WorkspaceResourceNotFound,
        ConsentChanged,
        ConnectionChanged,
        AuthorizationChanged,
        GitHubSecretsUnavailable,
    )
    async def confirm_candidate(
        product_id: UUID, pending_id: UUID, body: ConfirmCandidate, access: ConfirmationAccess
    ) -> None:
        candidate = body.candidate
        choice = Choice(
            body.user_id,
            body.login,
            Candidate(
                candidate.installation_id,
                candidate.repository_id,
                candidate.owner,
                candidate.repository,
            ),
        )
        request = Confirmation(
            product_id,
            pending_id,
            access.token,
            choice,
            body.connection_revision,
            body.authorization_revision,
        )
        await confirm(access.member, access.owner, access.oauth, request)

    @router.delete(
        prefix + "/consents/pending/{pending_id}",
        status_code=204,
        dependencies=[operation("github.consent.discard")],
    )
    @raises(AuthenticationRequired, WorkspaceResourceNotFound, ConsentChanged)
    async def cancel(
        product_id: UUID, pending_id: UUID, open_op: OpenMemberWrite, token: SessionToken
    ) -> None:
        async with open_op() as op:
            await discard(op, product_id, _token(token), pending_id)

    @router.get("/github/oauth/callback", dependencies=[operation("github.consent.callback")])
    async def callback(
        request: Request,
        browser: Browser,
        token: SessionToken,
        database: RequestDatabase,
        oauth: OAuth,
    ) -> RedirectResponse:
        redirect = _return(browser.origin)
        states = request.query_params.getlist("state")
        codes = request.query_params.getlist("code")
        if token is None or oauth is None or len(states) != 1 or len(codes) != 1:
            return redirect
        if not 1 <= len(states[0]) <= 256 or not 1 <= len(codes[0]) <= 2048:
            return redirect
        state = SecretStr(states[0])
        async with database.sessions() as db:
            scope = await state_scope(db, state)
        if scope is None:
            return redirect
        workspace_id, product_id = scope
        try:
            open_op = await open_member_write(workspace_id, database, token)
            await complete(
                open_op,
                oauth,
                CallbackInput(product_id, SecretStr(token), state, SecretStr(codes[0])),
            )
        except ApplicationException:
            return redirect
        return redirect

    return router

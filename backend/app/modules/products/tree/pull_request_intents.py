"""Record and preflight a reviewed PR request without provider writes."""

from typing import Literal, Protocol
from uuid import UUID

from app.modules.products.public import Develop, require_decision
from app.modules.products.tree import branch_associations
from app.modules.products.tree.entities import (
    AssociationKind,
    BranchAssociation,
    Pbi,
    PullRequestIntent,
    PullRequestIntentState,
    PullRequestOperation,
)
from app.modules.products.tree.github_read import valid_branch_ref
from app.modules.products.tree.github_reconciliation import (
    ReconciliationCandidate,
    ReconciliationTarget,
    terminal_candidate,
)
from app.modules.products.tree.pull_requests import Grant, ProviderUnavailable
from app.modules.products.tree.repositories import TreeWriter
from app.modules.workspaces.public import WorkspaceResourceNotFound
from app.platform.exceptions import ConflictException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert


class TerminalEvidence(branch_associations.Provider, Protocol):
    """Read a previously created PR under the current individual grant."""

    async def evidence(self, grant: Grant, number: int) -> bytes | None:
        """Return current provider evidence for the exact PR."""
        ...


class IntentConflict(ConflictException):
    """An ID or pending branch/base pair already represents different work."""

    code = "pull_request_intent_conflict"
    message = "The intent conflicts with an existing request. Review it again."


class IntentRequest(BaseModel, extra="forbid"):
    """An explicit authorization for the exact immutable proposal."""

    id: UUID
    task_id: UUID | None = None
    repository_id: int = Field(gt=0, lt=2**63)
    head_ref: str = Field(min_length=1, max_length=255)
    head_sha: str = Field(pattern=r"^[0-9a-f]{40}$")
    base_ref: str = Field(min_length=1, max_length=255)
    title: str = Field(min_length=1, max_length=256)
    body: str = Field(max_length=65536)
    kind: AssociationKind
    authorize: Literal[True]


class IntentView(BaseModel):
    """Stored proposal, including its author and persistent state."""

    model_config = ConfigDict(from_attributes=True)
    id: UUID
    product_id: UUID
    account_id: UUID
    pbi_id: UUID
    task_id: UUID | None
    repository_id: int
    connection_revision: UUID | None
    authorization_revision: UUID | None
    head_ref: str
    head_sha: str
    base_ref: str
    title: str
    body: str
    kind: AssociationKind
    state: PullRequestIntentState


class Preflight(BaseModel):
    """A point-in-time result; ready does not create a pull request."""

    intent: IntentView
    result: Literal["ready", "unverified", "stale", "canceled"]


async def _link(
    tree: TreeWriter, pbi: UUID, task: UUID | None, repo: int, ref: str
) -> BranchAssociation | None:
    spec = await tree.find_specification(pbi)
    spec_id = spec.id if task is not None and spec is not None else None
    return await tree.operation.db.scalar(
        select(BranchAssociation).where(
            BranchAssociation.product_id == tree.product.id,
            BranchAssociation.repository_id == repo,
            BranchAssociation.ref == ref,
            BranchAssociation.pbi_id == (pbi if task is None else None),
            BranchAssociation.spec_id == spec_id,
            BranchAssociation.task_id == task,
        )
    )


async def _owned(tree: TreeWriter, pbi: UUID, identifier: UUID) -> PullRequestIntent:
    intent = await tree.operation.db.get(PullRequestIntent, identifier)
    if intent is None or (intent.product_id, intent.pbi_id, intent.account_id) != (
        tree.product.id,
        pbi,
        tree.operation.access.account_id,
    ):
        raise WorkspaceResourceNotFound()
    return intent


def _same(intent: PullRequestIntent, pbi: UUID, account: UUID, body: IntentRequest) -> bool:
    return (
        intent.pbi_id,
        intent.account_id,
        intent.task_id,
        intent.repository_id,
        intent.head_ref,
        intent.head_sha,
        intent.base_ref,
        intent.title,
        intent.body,
        intent.kind,
    ) == (
        pbi,
        account,
        body.task_id,
        body.repository_id,
        body.head_ref,
        body.head_sha,
        body.base_ref,
        body.title,
        body.body,
        body.kind,
    )


async def _ensure_terminal(
    old: PullRequestIntent,
    operation: PullRequestOperation,
    grant: Grant,
    provider: branch_associations.Provider | None,
    evidence: TerminalEvidence | None,
) -> None:
    if operation.state not in {"created", "reconciled"} or evidence is None:
        raise IntentConflict()
    if operation.provider_id is None or operation.number is None or provider is None:
        raise IntentConflict()
    current = await evidence.current_grant(grant.account_id, grant.workspace_id, grant.product_id)
    if current != grant:
        raise IntentConflict()
    response = await evidence.evidence(grant, operation.number)
    target = ReconciliationTarget(
        old.id, old.repository_id, old.head_ref, old.head_sha, old.base_ref
    )
    identity = ReconciliationCandidate(operation.provider_id, operation.number)
    if response is None or not terminal_candidate(target, identity, response):
        raise IntentConflict()
    if (
        await evidence.current_grant(grant.account_id, grant.workspace_id, grant.product_id)
        != grant
    ):
        raise IntentConflict()
    if (
        await provider.current_grant(grant.account_id, grant.workspace_id, grant.product_id)
        != grant
    ):
        raise IntentConflict()


async def _release_terminal_targets(
    tree: TreeWriter,
    body: IntentRequest,
    grant: Grant,
    provider: branch_associations.Provider | None,
    evidence: TerminalEvidence | None,
) -> None:
    rows = (
        await tree.operation.db.execute(
            select(PullRequestIntent, PullRequestOperation)
            .join(PullRequestOperation, PullRequestIntent.id == PullRequestOperation.intent_id)
            .where(
                PullRequestIntent.product_id == tree.product.id,
                PullRequestIntent.repository_id == body.repository_id,
                PullRequestIntent.head_ref == body.head_ref,
                PullRequestIntent.base_ref == body.base_ref,
                PullRequestOperation.state != "blocked",
            )
        )
    ).all()
    for old, operation in rows:
        await _ensure_terminal(old, operation, grant, provider, evidence)
        if old.state == "pending":
            old.state = "stale"
    if rows:
        await tree.operation.db.flush()


async def create(
    tree: TreeWriter,
    pbi: UUID,
    body: IntentRequest,
    provider: branch_associations.Provider | None,
    evidence: TerminalEvidence | None = None,
) -> IntentView:
    """Freeze exactly one authorized proposal from a saved branch association."""
    await require_decision(tree.operation, tree.product.id, Develop(), human=True)
    if (
        not valid_branch_ref(body.head_ref)
        or not valid_branch_ref(body.base_ref)
        or body.head_ref == body.base_ref
    ):
        raise branch_associations.InvalidBranch()
    grant = await branch_associations._grant(tree, pbi, body.task_id, provider)
    if grant.repository_id != body.repository_id:
        raise IntentConflict()
    existing = await tree.operation.db.get(PullRequestIntent, body.id)
    if existing is not None:
        if existing.product_id != tree.product.id or not _same(
            existing, pbi, tree.operation.access.account_id, body
        ):
            raise IntentConflict()
        return IntentView.model_validate(existing)
    await _release_terminal_targets(tree, body, grant, provider, evidence)
    link = await _link(tree, pbi, body.task_id, body.repository_id, body.head_ref)
    if link is None or link.verified_head != body.head_sha:
        raise IntentConflict()
    values = body.model_dump(exclude={"authorize"})
    values.update(
        product_id=tree.product.id,
        pbi_id=pbi,
        account_id=tree.operation.access.account_id,
        state="pending",
        connection_revision=grant.connection_revision,
        authorization_revision=grant.authorization_revision,
    )
    inserted = await tree.operation.db.scalar(
        insert(PullRequestIntent)
        .values(**values)
        .on_conflict_do_nothing()
        .returning(PullRequestIntent.id)
    )
    if inserted is None:
        raise IntentConflict()
    intent = await tree.operation.db.get(PullRequestIntent, inserted)
    assert intent is not None
    return IntentView.model_validate(intent)


def _matches_frozen_scope(
    intent: PullRequestIntent, grant: Grant, link: BranchAssociation | None
) -> bool:
    return (
        grant.repository_id == intent.repository_id
        and grant.connection_revision == intent.connection_revision
        and grant.authorization_revision == intent.authorization_revision
        and link is not None
        and link.verified_head == intent.head_sha
    )


async def _work_in_scope(tree: TreeWriter, intent: PullRequestIntent) -> bool:
    try:
        await tree.require_item(Pbi, intent.pbi_id)
        if intent.task_id is None:
            return True
        spec = await tree.find_specification(intent.pbi_id)
        return spec is not None and await tree.find_task(spec.id, intent.task_id) is not None
    except WorkspaceResourceNotFound:
        return False


async def preflight(
    tree: TreeWriter, pbi: UUID, identifier: UUID, provider: branch_associations.Provider | None
) -> Preflight:
    """Recheck the frozen scope, both refs and current individual grant."""
    await require_decision(tree.operation, tree.product.id, Develop(), human=True)
    intent = await _owned(tree, pbi, identifier)
    if intent.state != "pending":
        return Preflight(intent=IntentView.model_validate(intent), result=intent.state)
    grant = await branch_associations._provider_grant(tree, provider)
    if not await _work_in_scope(tree, intent):
        intent.state = "stale"
        return Preflight(intent=IntentView.model_validate(intent), result="stale")
    link = await _link(tree, pbi, intent.task_id, intent.repository_id, intent.head_ref)
    if not _matches_frozen_scope(intent, grant, link):
        intent.state = "stale"
        return Preflight(intent=IntentView.model_validate(intent), result="stale")
    if provider is None:
        raise ProviderUnavailable()
    head = await provider.lookup_branch(grant, intent.head_ref)
    base = await provider.lookup_branch(grant, intent.base_ref)
    if (
        await provider.current_grant(grant.account_id, grant.workspace_id, grant.product_id)
        != grant
    ):
        raise WorkspaceResourceNotFound()
    if head is not None and head != intent.head_sha:
        intent.state = "stale"
        return Preflight(intent=IntentView.model_validate(intent), result="stale")
    if head is None or base is None:
        return Preflight(intent=IntentView.model_validate(intent), result="unverified")
    return Preflight(intent=IntentView.model_validate(intent), result="ready")


async def cancel(tree: TreeWriter, pbi: UUID, identifier: UUID) -> IntentView:
    """Cancel the caller's request without implying a provider action."""
    await require_decision(tree.operation, tree.product.id, Develop(), human=True)
    intent = await _owned(tree, pbi, identifier)
    operation = await tree.operation.db.get(PullRequestOperation, identifier)
    if operation is not None and operation.state != "blocked":
        raise IntentConflict()
    intent.state = "canceled"
    return IntentView.model_validate(intent)

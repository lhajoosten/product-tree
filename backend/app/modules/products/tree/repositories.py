"""All tree queries and writes participate in the authorized workspace transaction."""

from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Literal
from uuid import UUID

from app.modules.products.public import (
    CardBackground,
    EstimateRule,
    ProductIcon,
    ProductView,
    estimate_rules,
    retire_product,
    set_background,
    set_icon,
)
from app.modules.products.tree.entities import (
    BranchNote,
    Criterion,
    Epic,
    ExecutionEvent,
    Feature,
    IdeaVersion,
    NamedItem,
    Pbi,
    PbiSpecification,
    Release,
    ReleaseChange,
    ReleaseEpic,
    ReleaseFeature,
    Retirement,
    SpecificationVersion,
    Sprint,
    SprintMembership,
    Task,
    TaskBlocker,
    TaskCriterion,
)
from app.modules.products.tree.exceptions import BlockerResolved, NoteResolved, SprintNameTaken
from app.modules.products.tree.lifecycle import Stage
from app.modules.workspaces.public import WorkspaceOperation, WorkspaceResourceNotFound
from app.platform.persistence import Reader, Writer, translate_unique
from sqlalchemy import Select, delete, func, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import defer


@dataclass(frozen=True)
class TaskContent:
    """Editable task content and its links within a specification."""

    name: str
    change: str
    limits: str
    criterion_ids: tuple[UUID, ...]


@dataclass(frozen=True)
class TaskRow:
    """Fields needed for the explorer without loading the complete specification."""

    id: UUID
    name: str
    pbi_id: UUID


@dataclass(frozen=True)
class Transition:
    """Only fields needed for current status and its provenance."""

    pbi_id: UUID
    task_id: UUID | None
    result: Stage
    actor_id: UUID
    occurred_at: datetime


@dataclass(frozen=True)
class TreeRows:
    """One product's structural rows and release membership indexes."""

    releases: list[Release]
    epics: list[Epic]
    features: list[Feature]
    pbis: list[Pbi]
    default_estimate: EstimateRule
    pinned_estimates: dict[UUID, EstimateRule]
    epic_scope: dict[UUID, list[UUID]]
    feature_scope: dict[UUID, list[UUID]]
    transitions: list[Transition]
    ideas: list[IdeaVersion]
    blockers: list[TaskBlocker]
    notes: list[BranchNote]
    tasks: list[TaskRow]
    sprints: list[Sprint]
    sprint_members: dict[UUID, list[UUID]]


@dataclass(frozen=True)
class SpecificationRows:
    """One revision of a draft, including criteria and task links."""

    spec: PbiSpecification
    criteria: list[Criterion]
    tasks: list[Task]
    links: dict[UUID, list[UUID]]


class TreeReader(Reader):
    """Queries on a product already locked in the authorized workspace."""

    def __init__(self, op: WorkspaceOperation, product: ProductView) -> None:
        """Bind the authorized session to the locked product."""
        super().__init__(op.db)
        self.product = product
        self.operation = op

    async def require_item[T: NamedItem](self, model: type[T], item: UUID) -> T:
        """Reject missing and cross-product references alike."""
        row = await self._session.get(model, (self.product.id, item))
        if row is None or row.retirement_id is not None:
            raise WorkspaceResourceNotFound()
        return row

    async def _ideas(self) -> list[IdeaVersion]:
        latest = await self._list(
            select(IdeaVersion)
            .where(IdeaVersion.product_id == self.product.id)
            .distinct(IdeaVersion.id)
            .order_by(IdeaVersion.id, IdeaVersion.revision.desc())
        )
        visible = [
            row
            for row in latest
            if row.action != "archive" or self.operation.access.role != "viewer"
        ]
        return sorted(visible, key=lambda row: row.created_at, reverse=True)

    async def idea_history(self, idea_id: UUID) -> list[IdeaVersion]:
        """Check visibility against the most recent version before returning any history."""
        rows = await self._list(
            select(IdeaVersion)
            .where(IdeaVersion.product_id == self.product.id, IdeaVersion.id == idea_id)
            .order_by(IdeaVersion.revision.desc())
        )
        if not rows or (rows[0].action == "archive" and self.operation.access.role == "viewer"):
            raise WorkspaceResourceNotFound()
        return rows

    async def recoverable(self) -> list[Retirement]:
        """Only inside this locked product and only for recovery readers."""
        return await self._list(
            select(Retirement)
            .where(Retirement.product_id == self.product.id, Retirement.restored_at.is_(None))
            .order_by(Retirement.created_at.desc(), Retirement.id)
        )

    async def revisions(self, ids: list[UUID]) -> dict[UUID, int]:
        """Bind the preview to the current specifications."""
        rows = await self._session.execute(
            select(PbiSpecification.pbi_id, PbiSpecification.revision).where(
                PbiSpecification.product_id == self.product.id, PbiSpecification.pbi_id.in_(ids)
            )
        )
        return dict(rows.tuples().all())

    def _active_releases(self) -> Select[tuple[UUID]]:
        return select(Release.id).where(
            Release.product_id == self.product.id, Release.retirement_id.is_(None)
        )

    async def protected_events(self, ids: set[UUID]) -> int:
        """Count irreversible events, even when the displayed stage has changed back."""
        return (
            await self._session.scalar(
                select(func.count())
                .select_from(ExecutionEvent)
                .where(
                    ExecutionEvent.product_id == self.product.id,
                    ExecutionEvent.pbi_id.in_(ids),
                    ExecutionEvent.action != "ready",
                )
            )
            or 0
        )

    async def accepted_releases(self) -> list[Release]:
        """Get the releases that must survive this write unchanged."""
        return await self._list(
            select(Release).where(
                Release.product_id == self.product.id, Release.acceptance_record.is_not(None)
            )
        )

    async def release_versions(self) -> dict[UUID, tuple[int, int]]:
        """Read both version counters in a single product-scoped query."""
        latest = (
            select(func.max(ExecutionEvent.version))
            .where(ExecutionEvent.product_id == Pbi.product_id, ExecutionEvent.pbi_id == Pbi.id)
            .scalar_subquery()
        )
        spec = (
            select(PbiSpecification.revision)
            .where(PbiSpecification.product_id == Pbi.product_id, PbiSpecification.pbi_id == Pbi.id)
            .scalar_subquery()
        )
        result = await self._session.execute(
            select(Pbi.id, spec, latest).where(
                Pbi.product_id == self.product.id, Pbi.release_id.is_not(None)
            )
        )
        return {pbi: (revision or 0, version or 0) for pbi, revision, version in result}

    async def hidden_members(self, plan: UUID, *, sprint: bool) -> bool:
        """A hidden member must retain a valid assignment for its own recovery."""
        member = (
            Pbi.id.in_(
                select(SprintMembership.pbi_id).where(
                    SprintMembership.product_id == self.product.id,
                    SprintMembership.sprint_id == plan,
                )
            )
            if sprint
            else Pbi.release_id == plan
        )
        return await self._exists(
            select(Pbi.id).where(
                Pbi.product_id == self.product.id, Pbi.retirement_id.is_not(None), member
            )
        )

    async def history(self, pbi: UUID) -> list[ExecutionEvent]:
        """Read one ordered stream scoped to the locked product."""
        return await self._list(
            select(ExecutionEvent)
            .where(ExecutionEvent.product_id == self.product.id, ExecutionEvent.pbi_id == pbi)
            .order_by(ExecutionEvent.version)
        )

    async def backlog(self) -> list[Pbi]:
        """Resolve the current global slots under the product lock."""
        return await self._list(
            select(Pbi)
            .where(Pbi.product_id == self.product.id, Pbi.retirement_id.is_(None))
            .order_by(Pbi.priority.desc())
        )

    async def siblings(
        self, kind: Literal["epic", "feature", "task"], parent: UUID
    ) -> list[Epic] | list[Feature] | list[Task]:
        """Use the same explicit order and fallback as the Explorer."""
        if kind == "epic":
            if parent != self.product.id:
                raise WorkspaceResourceNotFound()
            return await self._list(
                select(Epic)
                .where(Epic.product_id == parent, Epic.retirement_id.is_(None))
                .order_by(Epic.sort_index, func.lower(Epic.name), Epic.id)
            )
        if kind == "feature":
            await self.require_item(Epic, parent)
            return await self._list(
                select(Feature)
                .where(
                    Feature.product_id == self.product.id,
                    Feature.epic_id == parent,
                    Feature.retirement_id.is_(None),
                )
                .order_by(Feature.sort_index, func.lower(Feature.name), Feature.id)
            )
        spec = await self.read_specification(parent)
        return spec.tasks if spec else []

    async def highest_priority(self) -> int:
        """Read the highest existing position under the product lock."""
        return (
            await self._session.scalar(
                select(func.max(Pbi.priority)).where(Pbi.product_id == self.product.id)
            )
            or 0
        )

    async def latest_transitions(self) -> list[Transition]:
        """Only the latest decision for each target belongs in the board snapshot."""
        event = ExecutionEvent
        rows = await self._session.execute(
            select(event.pbi_id, event.task_id, event.result, event.actor_id, event.occurred_at)
            .where(event.product_id == self.product.id)
            .distinct(event.pbi_id, event.task_id)
            .order_by(event.pbi_id, event.task_id, event.version.desc())
        )
        return [Transition(*row) for row in rows]

    async def snapshot(self) -> TreeRows:
        """Fetch each collection once, including empty planned branches."""

        async def items[T: NamedItem](model: type[T]) -> list[T]:
            query = select(model).where(
                model.product_id == self.product.id, model.retirement_id.is_(None)
            )
            if issubclass(model, (Epic, Feature)):
                query = query.order_by(model.sort_index)
            return await self._list(query.order_by(func.lower(model.name), model.id))

        epic_scope: dict[UUID, list[UUID]] = {}
        for link in await self._session.scalars(
            select(ReleaseEpic).where(
                ReleaseEpic.release_id.in_(self._active_releases()),
                ReleaseEpic.product_id == self.product.id,
            )
        ):
            epic_scope.setdefault(link.epic_id, []).append(link.release_id)
        feature_scope: dict[UUID, list[UUID]] = {}
        for scope in await self._session.scalars(
            select(ReleaseFeature).where(
                ReleaseFeature.release_id.in_(self._active_releases()),
                ReleaseFeature.product_id == self.product.id,
            )
        ):
            feature_scope.setdefault(scope.feature_id, []).append(scope.release_id)
        tasks = await self._session.execute(
            select(Task.id, Task.name, PbiSpecification.pbi_id)
            .join(PbiSpecification)
            .where(PbiSpecification.product_id == self.product.id, Task.retirement_id.is_(None))
            .order_by(Task.sort_index, func.lower(Task.name), Task.id)
        )
        memberships = await self._session.scalars(
            select(SprintMembership)
            .where(
                SprintMembership.product_id == self.product.id,
                SprintMembership.pbi_id.in_(
                    select(Pbi.id).where(
                        Pbi.product_id == self.product.id, Pbi.retirement_id.is_(None)
                    )
                ),
            )
            .order_by(SprintMembership.pbi_id)
        )
        members: dict[UUID, list[UUID]] = {}
        for row in memberships:
            members.setdefault(row.sprint_id, []).append(row.pbi_id)
        default, pinned = await estimate_rules(self.operation, self.product.id)
        return TreeRows(
            default_estimate=default,
            transitions=await self.latest_transitions(),
            ideas=await self._ideas(),
            blockers=await self._list(
                select(TaskBlocker)
                .join(Task)
                .join(PbiSpecification)
                .join(Pbi)
                .where(
                    PbiSpecification.product_id == self.product.id,
                    Task.retirement_id.is_(None),
                    Pbi.retirement_id.is_(None),
                )
                .order_by(TaskBlocker.created_at.desc(), TaskBlocker.id)
            ),
            notes=await self._list(
                select(BranchNote)
                .where(BranchNote.product_id == self.product.id)
                .order_by(BranchNote.created_at.desc(), BranchNote.id)
            ),
            pinned_estimates=pinned,
            sprints=await items(Sprint),
            sprint_members=members,
            releases=await items(Release),
            epics=await items(Epic),
            features=await items(Feature),
            pbis=await items(Pbi),
            epic_scope=epic_scope,
            feature_scope=feature_scope,
            tasks=[TaskRow(identifier, name, pbi) for identifier, name, pbi in tasks],
        )

    async def version_index(self, pbi: UUID) -> list[SpecificationVersion]:
        """Scope all reads through the active PBI, omitting large payloads."""
        spec = await self.find_specification(pbi)
        if not spec:
            return []
        return await self._list(
            select(SpecificationVersion)
            .options(defer(SpecificationVersion.snapshot))
            .where(SpecificationVersion.spec_id == spec.id)
            .order_by(SpecificationVersion.revision.desc())
        )

    async def version(self, spec: UUID, revision: int) -> SpecificationVersion | None:
        """Read a copy for a specification already scoped by find_specification."""
        return await self._session.get(SpecificationVersion, (spec, revision))

    async def visible_tasks(self, ids: list[UUID]) -> set[UUID]:
        """A saved copy never becomes an alternate way to access retired work."""
        rows = await self._session.scalars(
            select(Task.id)
            .join(PbiSpecification)
            .join(Pbi)
            .where(
                PbiSpecification.product_id == self.product.id,
                Task.id.in_(ids),
                Task.retirement_id.is_(None),
                Pbi.retirement_id.is_(None),
            )
        )
        return set(rows)

    async def find_specification(self, pbi: UUID) -> PbiSpecification | None:
        """Check PBI ownership before looking up its optional draft."""
        await self.require_item(Pbi, pbi)
        return await self._optional(
            select(PbiSpecification).where(
                PbiSpecification.product_id == self.product.id, PbiSpecification.pbi_id == pbi
            )
        )

    async def criteria(self, spec: UUID) -> list[Criterion]:
        """Read criteria by their stable position."""
        return await self._list(
            select(Criterion).where(Criterion.spec_id == spec).order_by(Criterion.position)
        )

    async def read_specification(self, pbi: UUID) -> SpecificationRows | None:
        """Read all fields in the current transaction."""
        spec = await self.find_specification(pbi)
        if spec is None:
            return None
        return await self.load_specification(spec)

    async def load_specification(self, spec: PbiSpecification) -> SpecificationRows:
        """Load children of a verified specification in display order."""
        links: dict[UUID, list[UUID]] = {}
        for link in await self._session.scalars(
            select(TaskCriterion)
            .where(TaskCriterion.spec_id == spec.id)
            .order_by(TaskCriterion.criterion_id)
        ):
            links.setdefault(link.task_id, []).append(link.criterion_id)
        tasks = await self._session.scalars(
            select(Task)
            .where(Task.spec_id == spec.id, Task.retirement_id.is_(None))
            .order_by(Task.sort_index, func.lower(Task.name), Task.id)
        )
        return SpecificationRows(spec, await self.criteria(spec.id), list(tasks), links)

    async def find_task(self, spec: UUID, identifier: UUID) -> Task | None:
        """Look up a task only within the reviewed draft."""
        row = await self._session.get(Task, (spec, identifier))
        return row if row and row.retirement_id is None else None

    async def feature_releases(self, feature: UUID) -> set[UUID]:
        """Include explicit scope even when there are no scheduled descendants."""
        return set(
            await self._session.scalars(
                select(ReleaseFeature.release_id).where(
                    ReleaseFeature.release_id.in_(self._active_releases()),
                    ReleaseFeature.product_id == self.product.id,
                    ReleaseFeature.feature_id == feature,
                )
            )
        )

    async def has_active_sprint(self) -> bool:
        """Read under the same product lock as the transition."""
        return await self._exists(
            select(Sprint.id).where(Sprint.product_id == self.product.id, Sprint.state == "active")
        )

    async def sprint_name_taken(self, name: str) -> bool:
        """Compare names with the same normalization as the unique index."""
        return await self._exists(
            select(Sprint.id).where(
                Sprint.product_id == self.product.id,
                func.lower(func.btrim(Sprint.name)) == func.lower(name),
            )
        )

    async def sprint_membership(self, pbi: UUID) -> SprintMembership | None:
        """Find the PBI's single optional sprint within this product."""
        return await self._session.get(SprintMembership, (self.product.id, pbi))


class TreeWriter(TreeReader, Writer):
    """Stage changes against the exclusively locked product."""

    async def _blocker_target(self, pbi: UUID, task: UUID) -> UUID:
        spec = await self.find_specification(pbi)
        if spec is None or await self.find_task(spec.id, task) is None:
            raise WorkspaceResourceNotFound()
        return spec.id

    async def add_blocker(self, pbi: UUID, task: UUID, text: str) -> None:
        """Check active parentage under the product lock."""
        spec = await self._blocker_target(pbi, task)
        self._add(
            TaskBlocker(
                spec_id=spec, task_id=task, text=text, actor_id=self.operation.access.account_id
            )
        )

    async def resolve_blocker(self, pbi: UUID, task: UUID, report: UUID, text: str) -> None:
        """Preserve the report, including when another editor resolved it first."""
        spec = await self._blocker_target(pbi, task)
        row = await self._optional(
            select(TaskBlocker).where(
                TaskBlocker.spec_id == spec, TaskBlocker.task_id == task, TaskBlocker.id == report
            )
        )
        if row is None:
            raise WorkspaceResourceNotFound()
        if row.resolved_at is not None:
            raise BlockerResolved()
        row.resolution = text
        row.resolved_by = self.operation.access.account_id
        row.resolved_at = datetime.now(UTC)

    async def add_note(self, kind: Literal["epic", "feature"], key: UUID, text: str) -> None:
        """Bind the note to an active, local branch."""
        if kind == "epic":
            await self.require_item(Epic, key)
        else:
            await self.require_item(Feature, key)
        self._add(
            BranchNote(
                product_id=self.product.id,
                epic_id=key if kind == "epic" else None,
                feature_id=key if kind == "feature" else None,
                text=text,
                actor_id=self.operation.access.account_id,
            )
        )
        await self._flush()

    async def resolve_note(self, note_id: UUID) -> None:
        """Recheck visibility and record the actor under the same product lock."""
        note = await self._session.get(BranchNote, (self.product.id, note_id))
        if note is None:
            raise WorkspaceResourceNotFound()
        if note.epic_id is not None:
            await self.require_item(Epic, note.epic_id)
        elif note.feature_id is not None:
            await self.require_item(Feature, note.feature_id)
        if note.resolved_at is not None:
            raise NoteResolved()
        note.resolved_by = self.operation.access.account_id
        note.resolved_at = datetime.now(UTC)
        await self._flush()

    async def retire_branch(
        self, root: NamedItem | Task | None, state: str, snapshot: str
    ) -> Retirement:
        """Mark active descendants together, retaining independent retirements."""
        record = Retirement(
            product_id=self.product.id,
            actor_id=self.operation.access.account_id,
            state=state,
            snapshot=snapshot,
        )
        self._add(record)
        await self._flush()
        if root is None:
            await retire_product(self.operation, self.product.id, record.id)
            return record
        root.retirement_id = record.id
        if not isinstance(root, (Epic, Feature, Pbi)):
            return record
        if isinstance(root, Pbi):
            ids = [root.id]
        else:
            features = (
                [root.id]
                if isinstance(root, Feature)
                else list(
                    await self._session.scalars(
                        update(Feature)
                        .where(
                            Feature.product_id == self.product.id,
                            Feature.epic_id == root.id,
                            Feature.retirement_id.is_(None),
                        )
                        .values(retirement_id=record.id)
                        .returning(Feature.id)
                    )
                )
            )
            ids = list(
                await self._session.scalars(
                    update(Pbi)
                    .where(
                        Pbi.product_id == self.product.id,
                        Pbi.feature_id.in_(features),
                        Pbi.retirement_id.is_(None),
                    )
                    .values(retirement_id=record.id)
                    .returning(Pbi.id)
                )
            )
        specs = select(PbiSpecification.id).where(
            PbiSpecification.product_id == self.product.id, PbiSpecification.pbi_id.in_(ids)
        )
        await self._session.execute(
            update(Task)
            .where(Task.spec_id.in_(specs), Task.retirement_id.is_(None))
            .values(retirement_id=record.id)
        )
        return record

    async def append_event(self, event: ExecutionEvent) -> None:
        """Flush the server timestamp before returning history."""
        self._add(event)
        await self._flush()

    async def estimate_rule(self, pbi_id: UUID) -> EstimateRule:
        """Resolve the effective planning rule under the write lock."""
        default, pinned = await estimate_rules(self.operation, self.product.id, pbi_id)
        return pinned.get(pbi_id, default)

    async def rename(self, item: NamedItem | Task, name: str) -> None:
        """Flush under the product lock to catch duplicate sprint names."""
        with translate_unique("uq_sprints_product_name", SprintNameTaken):
            item.name = name
            await self._flush()

    async def change_background(self, value: CardBackground) -> None:
        """Delegate changes to Products."""
        await set_background(self.operation, self.product.id, value)

    async def change_icon(self, value: ProductIcon) -> None:
        """Delegate changes to Products."""
        await set_icon(self.operation, self.product.id, value)

    async def release_closed_membership(self, pbi: UUID) -> None:
        """Restored work is unplanned. The cancelled outcome remains in the closure."""
        membership = await self.sprint_membership(pbi)
        if membership is None:
            return
        sprint = await self.require_item(Sprint, membership.sprint_id)
        if sprint.state == "closed":
            await self.remove_sprint_membership(membership)

    async def remove_sprint_membership(self, membership: SprintMembership) -> None:
        """Remove the reviewed sprint membership."""
        await self._delete(membership)

    async def save_idea(self, row: IdeaVersion) -> None:
        """Flush to retrieve the database timestamp."""
        self._add(row)
        await self._flush()

    def record_version(self, spec: PbiSpecification, snapshot: str, *, baseline: bool) -> None:
        """Store the full content in the transaction that advanced it."""
        self._add(
            SpecificationVersion(
                spec_id=spec.id,
                revision=spec.revision,
                snapshot=snapshot,
                actor_id=None if baseline else self.operation.access.account_id,
                saved_at=None if baseline else datetime.now(UTC),
            )
        )

    async def flush_release_scope(self) -> None:
        """Check writes inside the same transaction before the workspace commits."""
        await self._flush()

    async def flush_specification(self) -> None:
        """Flush before reading back the updated specification."""
        await self._flush()

    async def include(self, release: UUID, item: Epic | Feature) -> None:
        """Plan a branch and its ancestors, even before the first PBI exists."""
        if item.product_id != self.product.id:
            raise WorkspaceResourceNotFound()
        epic = item.id if isinstance(item, Epic) else item.epic_id
        await self._session.execute(
            insert(ReleaseEpic)
            .values(product_id=item.product_id, release_id=release, epic_id=epic)
            .on_conflict_do_nothing()
        )
        if isinstance(item, Feature):
            await self._session.execute(
                insert(ReleaseFeature)
                .values(product_id=item.product_id, release_id=release, feature_id=item.id)
                .on_conflict_do_nothing()
            )

    async def add[T: NamedItem](self, item: T) -> T:
        """Flush the generated identity before creating scope links."""
        if item.product_id != self.product.id:
            raise WorkspaceResourceNotFound()
        self._session.add(item)
        await self._flush()
        return item

    def move(self, item: Pbi, release_id: UUID | None) -> None:
        """Stage an assignment and its history entry together."""
        if item.product_id != self.product.id:
            raise WorkspaceResourceNotFound()
        self._add(
            ReleaseChange(
                product_id=item.product_id,
                pbi_id=item.id,
                previous_release_id=item.release_id,
                release_id=release_id,
                changed_by=self.operation.access.account_id,
            )
        )
        item.release_id = release_id

    async def create_specification(self, pbi: UUID) -> PbiSpecification:
        """Create the draft before binding its children."""
        spec = PbiSpecification(
            product_id=self.product.id,
            pbi_id=pbi,
            revision=0,
            goal="",
            scope="",
            rules="",
            examples="",
            questions="",
        )
        self._add(spec)
        await self._flush()
        return spec

    def append_criterion(self, spec: UUID, position: int, text: str) -> None:
        """Append a criterion without replacing any existing IDs."""
        self._add(Criterion(spec_id=spec, position=position, text=text))

    async def save_task(
        self,
        spec: UUID,
        task: Task | None,
        content: TaskContent,
    ) -> None:
        """Replace the links of exactly one task within its draft."""
        if task is None:
            task = Task(spec_id=spec)
            self._add(task)
        else:
            await self._session.execute(
                delete(TaskCriterion).where(
                    TaskCriterion.spec_id == task.spec_id, TaskCriterion.task_id == task.id
                )
            )
            # Remove links before changing the composite key on a parent move.
            task.spec_id = spec
        task.name, task.change, task.limits = content.name, content.change, content.limits
        await self._flush()
        self._add_all(
            TaskCriterion(spec_id=spec, task_id=task.id, criterion_id=c)
            for c in content.criterion_ids
        )

    def add_to_sprint(self, pbi: UUID, sprint: UUID) -> None:
        """Stage membership without touching the PBI's release."""
        self._add(SprintMembership(product_id=self.product.id, pbi_id=pbi, sprint_id=sprint))

    async def insert_sprint(self, name: str) -> Sprint:
        """Map the unique index race to the same failure as the locked precheck."""
        with translate_unique("uq_sprints_product_name", SprintNameTaken):
            return await self.add(Sprint(product_id=self.product.id, name=name))


async def start_facts(op: WorkspaceOperation, product_id: UUID, pbi_id: UUID) -> tuple[bool, bool]:
    """Resolve the parent estimate and criteria even for task execution."""
    pbi = await op.db.get(Pbi, (product_id, pbi_id))
    if pbi is None or pbi.retirement_id is not None:
        raise WorkspaceResourceNotFound()
    criteria = (
        select(Criterion)
        .join(PbiSpecification)
        .where(PbiSpecification.product_id == product_id, PbiSpecification.pbi_id == pbi_id)
    )
    return pbi.estimate_minutes is not None, bool(await op.db.scalar(select(criteria.exists())))

"""Creation and planning contracts for the product explorer."""

from datetime import date, datetime
from typing import Annotated, Literal
from uuid import UUID

from app.modules.products.public import CardBackground, EstimateRule, ProductIcon, StartRequirement
from app.modules.products.tree.lifecycle import Action, Stage
from app.modules.products.tree.specification import (
    Context,
    Name,
    Notes,
    SavedSpecification,
    TaskFields,
)
from app.platform.config import settings
from pydantic import AwareDatetime, BaseModel, Field, StringConstraints, model_validator

type DescriptionText = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=10000)
]


class DescriptionEdit(BaseModel, extra="forbid"):
    """Match only the field displayed when editing started. Null clears it."""

    id: UUID
    expected: DescriptionText | None
    value: DescriptionText | None


class ProductObjective(BaseModel, extra="forbid"):
    """Blank fields are explicitly cleared."""

    objective: DescriptionText | None
    purpose: DescriptionText | None


class ObjectiveEdit(BaseModel, extra="forbid"):
    """Save both reviewed values together."""

    expected: ProductObjective
    value: ProductObjective


class ProductDescription(DescriptionEdit):
    """Update one product field."""

    kind: Literal["product"]
    field: Literal["purpose", "objective"]


class EpicDescription(DescriptionEdit):
    """Update one epic field."""

    kind: Literal["epic"]
    field: Literal["problem", "outcome", "measure"]


class FeatureDescription(DescriptionEdit):
    """Update one feature field."""

    kind: Literal["feature"]
    field: Literal["capability", "scope", "exclusions", "rules", "examples"]


class CopyName(BaseModel, extra="forbid"):
    """Match the source label shown when the copy was opened."""

    id: UUID
    expected_name: Name
    name: Name


class CopyPlan(CopyName):
    """Start an empty product-level item."""

    kind: Literal["release", "sprint", "epic"]


class CopyFeature(CopyName):
    """Choose the new feature's epic without assigning releases."""

    kind: Literal["feature"]
    epic_id: UUID


class CopyPbi(CopyName):
    """Copy draft context and criterion text from one revision."""

    kind: Literal["pbi"]
    feature_id: UUID
    revision: int = Field(ge=0)


class CopyTask(CopyName):
    """Add an unlinked task to the same editable specification."""

    kind: Literal["task"]
    pbi_id: UUID
    revision: int = Field(ge=1)


type Duplicate = CopyPlan | CopyFeature | CopyPbi | CopyTask


class MoveFeature(BaseModel, extra="forbid"):
    """Keep the feature in every reviewed release, including empty scope."""

    kind: Literal["feature"]
    id: UUID
    source_id: UUID
    destination_id: UUID
    release_ids: list[UUID]


class PlannedItem(BaseModel, extra="forbid"):
    """Reject plan changes after preview."""

    id: UUID
    release_id: UUID | None
    sprint_id: UUID | None


class MovePbi(PlannedItem):
    """Change structural ownership without changing the plan."""

    kind: Literal["pbi"]
    source_id: UUID
    destination_id: UUID


class TaskParent(PlannedItem):
    """The reviewed criteria and planning context of one parent."""

    revision: int = Field(ge=0)


class MoveTask(BaseModel, extra="forbid"):
    """Explicit destination links replace the previous criterion links."""

    kind: Literal["task"]
    id: UUID
    source: TaskParent
    destination: TaskParent
    criterion_ids: list[UUID]


class RenameItem(BaseModel, extra="forbid"):
    """Compare only the field this change replaces."""

    kind: Literal["product", "epic", "feature", "release", "pbi", "sprint"]
    id: UUID
    expected_name: Name
    name: Name


class RenameTask(BaseModel, extra="forbid"):
    """Bind the task to its expected parent."""

    kind: Literal["task"]
    pbi_id: UUID
    id: UUID
    expected_name: Name
    name: Name


class SetBackground(BaseModel, extra="forbid"):
    """Choose or clear the shared explorer illustration."""

    kind: Literal["background"]
    background: CardBackground


class SetIcon(BaseModel, extra="forbid"):
    """Choose a shared product icon."""

    kind: Literal["icon"]
    icon: ProductIcon


class NewRelease(BaseModel, extra="forbid"):
    """Create an empty planning scope."""

    kind: Literal["release"]
    name: Name


class NewEpic(BaseModel, extra="forbid"):
    """Create a structural epic with optional initial scope."""

    kind: Literal["epic"]
    name: Name
    release_id: UUID | None


class NewFeature(BaseModel, extra="forbid"):
    """Add a feature to an existing epic."""

    kind: Literal["feature"]
    name: Name
    epic_id: UUID
    release_id: UUID | None


class NewPbi(BaseModel, extra="forbid"):
    """A title is enough to start a draft."""

    kind: Literal["pbi"]
    name: Name
    feature_id: UUID
    release_id: UUID | None


class PlanEpic(BaseModel, extra="forbid"):
    """Include an existing epic without copying work."""

    kind: Literal["plan_epic"]
    release_id: UUID
    epic_id: UUID


class PlanFeature(BaseModel, extra="forbid"):
    """Include an existing feature and its parent."""

    kind: Literal["plan_feature"]
    release_id: UUID
    feature_id: UUID


type TreeChange = (
    NewRelease | NewEpic | NewFeature | NewPbi | PlanEpic | PlanFeature | SetIcon | SetBackground
)


class Item(BaseModel, from_attributes=True):
    """Stable identity and display name."""

    id: UUID
    name: str


class ScopedEpic(Item):
    """One epic regardless of its release count."""

    problem: str | None = None
    outcome: str | None = None
    measure: str | None = None

    release_ids: list[UUID]


class ScopedFeature(Item):
    """One feature regardless of its release count."""

    capability: str | None = None
    scope: str | None = None
    exclusions: str | None = None
    rules: str | None = None
    examples: str | None = None

    release_ids: list[UUID]

    epic_id: UUID


type Minutes = Annotated[int, Field(strict=True, gt=0, le=2147483647)]


class EstimateEdit(BaseModel, extra="forbid"):
    """Detect an intervening change before replacing or clearing an estimate."""

    expected_minutes: Minutes | None
    estimate_minutes: Minutes | None


class Draft(Item):
    """The release is optional, the feature is required."""

    estimate_minutes: Minutes | None = None
    stage: Stage = "draft"
    estimate_rule: EstimateRule = "optional"
    priority: int
    feature_id: UUID
    release_id: UUID | None


class TaskSummary(Item):
    """Task identity, execution stage and structural reference."""

    stage: Stage = "todo"

    pbi_id: UUID


class NewSprint(BaseModel, extra="forbid"):
    """A named plan within one product."""

    name: Name


class DeliveryRevision(Item):
    """The approved PBI specification and execution history position."""

    feature_id: UUID
    revision: int
    execution_version: int


class ReviewFeature(Item):
    """Bind the parent even when the feature itself remains in scope."""

    epic_id: UUID


class ReleaseCandidate(BaseModel, extra="forbid"):
    """Identity, explicit scope and content bound to verification."""

    product_id: UUID
    release: Item
    version: int
    target_date: date | None
    promise: str | None
    epics: list[Item]
    features: list[ReviewFeature]
    items: list[DeliveryRevision]


class ReleaseReview(BaseModel, extra="forbid"):
    """Only these reviewed facts are echoed by the human confirmation."""

    candidate: ReleaseCandidate
    policy_revision: int
    evidence_id: UUID


class ReleaseAcceptance(ReleaseReview):
    """No publication is implied by this record."""

    actor_id: UUID
    accepted_at: datetime
    owners: list[UUID]


class ReleaseAssessment(BaseModel):
    """Missing verification never grants a decision."""

    review: ReleaseReview | None
    accepted: ReleaseAcceptance | None


class PublicationEvent(BaseModel, extra="forbid"):
    """Provider sequence orders deliveries independently of arrival time."""

    event_id: UUID
    sequence: int = Field(ge=1)
    source: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
    occurred_at: AwareDatetime
    state: Literal["awaiting", "failed", "confirmed"]


class PublicationRecord(BaseModel, extra="forbid"):
    """Only the trusted reconciler may populate this private record."""

    acceptance: ReleaseAcceptance
    events: list[PublicationEvent]


class ReleasePlan(Item):
    """Planning metadata, independent of delivery or acceptance."""

    accepted: ReleaseAcceptance | None = None
    publication: list[PublicationEvent] = Field(default_factory=list)
    promise: str | None = None
    target_date: date | None = None
    version: int = 0


class EditRelease(BaseModel, extra="forbid"):
    """Match the opened version even when clearing both fields."""

    promise: DescriptionText | None
    target_date: date | None
    version: int = Field(ge=0)


class EditSprint(BaseModel, extra="forbid"):
    """Set or clear the optional plan details."""

    kind: Literal["edit"]
    version: int = Field(ge=0)
    goal: (
        Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]
        | None
    )
    start_date: date | None
    end_date: date | None
    capacity_minutes: int | None = Field(gt=0, le=2147483647, strict=True)

    @model_validator(mode="after")
    def schedule(self) -> EditSprint:
        """A single known date is allowed."""
        if self.start_date and self.end_date and self.end_date < self.start_date:
            raise ValueError("End date must be on or after start date.")
        return self


class StartSprint(BaseModel, extra="forbid"):
    """Selection alone never changes lifecycle state."""

    kind: Literal["start"]
    version: int = Field(ge=0)


class SprintOutcome(BaseModel, extra="forbid"):
    """Review membership and exact displayed outcomes under the product lock."""

    id: UUID
    name: str
    stage: Stage
    estimate_minutes: int | None
    release_id: UUID | None


class CloseSprint(BaseModel, extra="forbid"):
    """The preview is checked again on submission."""

    kind: Literal["close"]
    version: int = Field(ge=0)
    items: list[SprintOutcome]
    destination_id: UUID | None
    destination_version: int | None


class SprintClosure(BaseModel):
    """Names and status stay stable even after subsequent work."""

    closed_at: datetime
    closed_by: UUID
    items: list[SprintOutcome]
    destination_id: UUID | None
    destination_name: str | None


class SprintSummary(Item):
    """Older recovery snapshots represent undated plans."""

    closure: SprintClosure | None = None

    goal: str | None = None
    start_date: date | None = None
    end_date: date | None = None
    capacity_minutes: int | None = None
    version: int = 0
    state: Literal["planned", "active", "closed"] = "planned"


class SprintPlan(SprintSummary):
    """References to existing backlog work."""

    pbi_ids: list[UUID]


class SprintAssignment(BaseModel, extra="forbid"):
    """Target one specific sprint for either an addition or a removal."""

    sprint_id: UUID
    included: bool = Field(strict=True)


class SprintTransfer(BaseModel, extra="forbid"):
    """Move from a reviewed sprint directly to another plan."""

    source_id: UUID
    destination_id: UUID

    @model_validator(mode="after")
    def distinct_plans(self) -> SprintTransfer:
        """A transfer must have a different destination."""
        if self.source_id == self.destination_id:
            raise ValueError("Choose two different sprints.")
        return self


class BlockerMessage(BaseModel, extra="forbid"):
    """Context for a report or its resolution."""

    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]


class Blocker(BaseModel, from_attributes=True):
    """A task impediment, independent of lifecycle progress."""

    id: UUID
    task_id: UUID
    text: str
    actor_id: UUID
    created_at: datetime
    resolution: str | None
    resolved_by: UUID | None
    resolved_at: datetime | None


class NewNote(BaseModel, extra="forbid"):
    """Epic questions and feature decisions are separate from PBI questions."""

    kind: Literal["epic", "feature"]
    id: UUID
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]


class Note(BaseModel, from_attributes=True):
    """The original text and actor survive resolution."""

    id: UUID
    epic_id: UUID | None
    feature_id: UUID | None
    text: str
    actor_id: UUID
    created_at: datetime
    resolved_by: UUID | None
    resolved_at: datetime | None


class Activity(BaseModel, from_attributes=True):
    """Latest visible work transitions, without private review reasons."""

    pbi_id: UUID
    task_id: UUID | None
    actor_id: UUID
    occurred_at: datetime
    result: Stage


class IdeaInput(BaseModel, extra="forbid"):
    """Title alone suffices for capture."""

    title: Name
    source: Annotated[str, StringConstraints(strip_whitespace=True, max_length=240)] = ""
    context: Notes = ""


class EditIdea(IdeaInput):
    """Replace the displayed revision."""

    kind: Literal["edit"]
    revision: int = Field(ge=1)


class ArchiveIdea(BaseModel, extra="forbid"):
    """Change visibility without losing content."""

    kind: Literal["archive", "restore"]
    revision: int = Field(ge=1)


class RefineNew(BaseModel, extra="forbid"):
    """Use the idea title and context to start a new draft."""

    kind: Literal["new"]
    revision: int = Field(ge=1)
    feature_id: UUID


class RefineLink(BaseModel, extra="forbid"):
    """Keep the original PBI unchanged."""

    kind: Literal["link"]
    revision: int = Field(ge=1)
    pbi_id: UUID


class IdeaSummary(BaseModel, from_attributes=True):
    """Context is loaded only on demand."""

    id: UUID
    revision: int
    action: Literal["capture", "edit", "archive", "restore", "refine"]
    pbi_id: UUID | None = None
    title: str
    source: str
    actor_id: UUID
    author_id: UUID
    created_at: datetime


class Idea(IdeaSummary):
    """One historical version."""

    context: str


class TreeSnapshot(BaseModel):
    """Structural items appear once, including unscheduled work."""

    icon: ProductIcon
    background: CardBackground
    purpose: str | None = None
    objective: str | None = None

    releases: list[ReleasePlan]
    epics: list[ScopedEpic]
    features: list[ScopedFeature]
    pbis: list[Draft]
    tasks: list[TaskSummary] = Field(default_factory=list)
    sprints: list[SprintPlan] = Field(default_factory=list)
    ideas: list[IdeaSummary] = Field(default_factory=list)
    blockers: list[Blocker] = Field(default_factory=list)
    notes: list[Note] = Field(default_factory=list)
    activity: list[Activity] = Field(default_factory=list)


class ReleaseAssignment(BaseModel, extra="forbid"):
    """Both values are explicit. Null represents unscheduled work."""

    expected_release_id: UUID | None
    release_id: UUID | None


class BacklogPosition(BaseModel, extra="forbid"):
    """An observed position and release, never a requested assignment."""

    id: UUID
    priority: int = Field(gt=0)
    release_id: UUID | None


class Reposition(BaseModel, extra="forbid"):
    """Move one item into another visible slot and retain the intervening order."""

    id: UUID
    target_id: UUID
    visible: list[UUID] = Field(min_length=2)


class SiblingOrder(Reposition):
    """The reviewed order of one parent, including hidden siblings."""

    kind: Literal["epic", "feature", "task"]
    parent_id: UUID
    expected: list[UUID]


class PriorityOrder(Reposition):
    """All reviewed product ranks and release assignments."""

    kind: Literal["pbi"]
    expected: list[BacklogPosition]


class BacklogSwap(BaseModel, extra="forbid"):
    """Exchange two visible positions without shifting hidden work."""

    item: BacklogPosition
    neighbor: BacklogPosition

    @model_validator(mode="after")
    def distinct_items(self) -> BacklogSwap:
        """Require two distinct PBIs."""
        if self.item.id == self.neighbor.id:
            raise ValueError("Choose two different items.")
        return self


class CriterionEdit(BaseModel, extra="forbid"):
    """Null appends a criterion. Existing wording can change without retargeting links."""

    id: UUID | None
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]


class GoalEdit(BaseModel, extra="forbid"):
    """Update only the goal from the reviewed specification revision."""

    kind: Literal["goal"]
    revision: int = Field(ge=0)
    goal: Notes


class SpecificationEdit(Context):
    """Edit the specification without replacing its tasks."""

    kind: Literal["specification"]
    revision: int = Field(ge=0)
    criteria: list[CriterionEdit]


class TaskEdit(TaskFields):
    """Null creates a new task under the addressed PBI."""

    kind: Literal["task"]
    revision: int = Field(ge=0)
    id: UUID | None

    @model_validator(mode="after")
    def unique_links(self) -> TaskEdit:
        """A criterion can only be linked once per task."""
        if len(set(self.criterion_ids)) != len(self.criterion_ids):
            raise ValueError("Choose each criterion once.")
        return self


class Specification(SavedSpecification):
    """The saved content plus current runtime capabilities."""

    can_ask: bool = Field(default_factory=lambda: settings.local_agents)


class RevisionSummary(BaseModel, from_attributes=True):
    """One retained specification. Legacy baselines lack attribution."""

    revision: int
    actor_id: UUID | None
    saved_at: datetime | None


class ExecutionEdit(BaseModel, extra="forbid"):
    """Review both execution order and the full specification revision."""

    version: int = Field(strict=True, ge=0)
    spec_revision: int = Field(strict=True, ge=0)
    task_id: UUID | None
    action: Action
    reason: (
        Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]
        | None
    ) = None


class HistoryEntry(BaseModel, from_attributes=True):
    """One attributable transition and its impact on parent progress."""

    version: int
    task_id: UUID | None
    action: Action
    actor_id: UUID
    occurred_at: datetime
    previous: Stage
    result: Stage
    parent_before: Stage
    parent_after: Stage
    reason: str | None
    spec_revision: int
    policy_revision: int | None


class WorkStatus(BaseModel):
    """The allowed decisions are scoped to this account and revision."""

    task_id: UUID | None
    stage: Stage
    actions: list[Action]


class Execution(BaseModel):
    """One PBI, its executable work and the timeline used to reconstruct progress."""

    version: int
    spec_revision: int
    parent: WorkStatus
    tasks: list[WorkStatus]
    missing_for_start: list[StartRequirement] = Field(default_factory=list)
    history: list[HistoryEntry]


class RetirementTarget(BaseModel, extra="forbid"):
    """Identity scoped to the current product."""

    id: UUID
    kind: Literal["product", "epic", "feature", "pbi", "task", "release", "sprint"]


class AffectedItem(Item):
    """One named record displayed in the preview."""

    kind: Literal["product", "epic", "feature", "pbi", "task", "sprint", "release", "criterion"]
    stage: Stage | None = None


class Impact(BaseModel):
    """The branch and reviewed version, safe to show to an editor."""

    root: AffectedItem
    children: list[AffectedItem]
    parent_id: UUID | None = None
    links: list[AffectedItem] = Field(default_factory=list)
    path: list[str] = Field(default_factory=list)
    destinations: list[AffectedItem] = Field(default_factory=list)
    destination_id: UUID | None = None
    blocked: str | None = None
    archive_blocked: str | None = None
    version: str


class Retire(BaseModel, extra="forbid"):
    """Confirm a preview without allowing the client to name descendants."""

    destination_id: UUID | None = None
    target: RetirementTarget
    version: str
    state: Literal["archived", "trashed"]


class RecoveryEntry(BaseModel):
    """An independently recoverable branch."""

    id: UUID
    root: AffectedItem
    product_id: UUID
    path: list[str] = Field(default_factory=list)
    parent_hidden: bool = False
    note: str | None = None
    count: int
    state: Literal["archived", "trashed"]

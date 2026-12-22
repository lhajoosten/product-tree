"""Product-local hierarchy, explicit release scope and PBI records."""

from datetime import date, datetime
from typing import Literal
from uuid import UUID, uuid4

from app.modules.products.tree.lifecycle import Action, Stage
from app.platform.database import Base
from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column


class PendingUndo(Base):
    """Only the latest reversible operation is offered to its author."""

    __tablename__ = "product_undos"
    product_id: Mapped[UUID] = mapped_column(ForeignKey("products.id"), primary_key=True)
    actor_id: Mapped[UUID] = mapped_column(primary_key=True)
    token: Mapped[UUID]
    inverse: Mapped[str | None] = mapped_column(Text)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class Retirement(Base):
    """The root and all active descendants share a single recovery identity."""

    __tablename__ = "retirements"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    product_id: Mapped[UUID] = mapped_column(ForeignKey("products.id"), index=True)
    actor_id: Mapped[UUID]
    state: Mapped[str] = mapped_column(String(10))
    snapshot: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    restored_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    __table_args__ = (
        CheckConstraint("state IN ('archived', 'trashed')", name="ck_retirement_state"),
    )


class NamedItem:
    """Composite keys keep every parent reference inside the product."""

    retirement_id: Mapped[UUID | None] = mapped_column(ForeignKey(Retirement.id))

    product_id: Mapped[UUID] = mapped_column(ForeignKey("products.id"), primary_key=True)
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    name: Mapped[str] = mapped_column(String(120))


class Release(NamedItem, Base):
    """A planning scope, independent of work ownership."""

    __tablename__ = "releases"
    publication_record: Mapped[str | None] = mapped_column(Text)
    acceptance_record: Mapped[str | None] = mapped_column(Text)
    promise: Mapped[str | None] = mapped_column(Text)
    target_date: Mapped[date | None]
    version: Mapped[int] = mapped_column(server_default="0")


class Epic(NamedItem, Base):
    """Top-level work in a product."""

    __tablename__ = "epics"
    problem: Mapped[str | None] = mapped_column(Text)
    outcome: Mapped[str | None] = mapped_column(Text)
    measure: Mapped[str | None] = mapped_column(Text)

    sort_index: Mapped[int | None]


class Feature(NamedItem, Base):
    """Work belonging to exactly one epic."""

    __tablename__ = "features"
    capability: Mapped[str | None] = mapped_column(Text)
    scope: Mapped[str | None] = mapped_column(Text)
    exclusions: Mapped[str | None] = mapped_column(Text)
    rules: Mapped[str | None] = mapped_column(Text)
    examples: Mapped[str | None] = mapped_column(Text)

    sort_index: Mapped[int | None]
    epic_id: Mapped[UUID]
    __table_args__ = (ForeignKeyConstraint(["product_id", "epic_id"], [Epic.product_id, Epic.id]),)


class BranchNote(Base):
    """The target never changes, even when the branch moves."""

    __tablename__ = "branch_notes"
    product_id: Mapped[UUID] = mapped_column(primary_key=True)
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    epic_id: Mapped[UUID | None]
    feature_id: Mapped[UUID | None]
    text: Mapped[str] = mapped_column(Text)
    actor_id: Mapped[UUID] = mapped_column(ForeignKey("accounts.id"))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.clock_timestamp()
    )
    resolved_by: Mapped[UUID | None] = mapped_column(ForeignKey("accounts.id"))
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    __table_args__ = (
        ForeignKeyConstraint(["product_id", "epic_id"], [Epic.product_id, Epic.id]),
        ForeignKeyConstraint(["product_id", "feature_id"], [Feature.product_id, Feature.id]),
        CheckConstraint("(epic_id IS NULL) <> (feature_id IS NULL)", name="ck_note_branch"),
        CheckConstraint("(resolved_at IS NULL) = (resolved_by IS NULL)", name="ck_note_resolution"),
    )


class ReleaseEpic(Base):
    """An epic can be planned before it has any features."""

    __tablename__ = "release_epics"
    product_id: Mapped[UUID] = mapped_column(primary_key=True)
    release_id: Mapped[UUID] = mapped_column(primary_key=True)
    epic_id: Mapped[UUID] = mapped_column(primary_key=True)
    __table_args__ = (
        ForeignKeyConstraint(["product_id", "release_id"], [Release.product_id, Release.id]),
        ForeignKeyConstraint(["product_id", "epic_id"], [Epic.product_id, Epic.id]),
    )


class ReleaseFeature(Base):
    """A planned feature retains its structural identity."""

    __tablename__ = "release_features"
    product_id: Mapped[UUID] = mapped_column(primary_key=True)
    release_id: Mapped[UUID] = mapped_column(primary_key=True)
    feature_id: Mapped[UUID] = mapped_column(primary_key=True)
    __table_args__ = (
        ForeignKeyConstraint(["product_id", "release_id"], [Release.product_id, Release.id]),
        ForeignKeyConstraint(["product_id", "feature_id"], [Feature.product_id, Feature.id]),
    )


class Pbi(NamedItem, Base):
    """A draft always has a feature and optionally one planned release."""

    __tablename__ = "pbis"
    estimate_minutes: Mapped[int | None]
    priority: Mapped[int]
    feature_id: Mapped[UUID]
    release_id: Mapped[UUID | None]
    __table_args__ = (
        CheckConstraint("estimate_minutes > 0", name="ck_pbi_estimate"),
        UniqueConstraint(
            "product_id",
            "priority",
            name="uq_pbis_product_priority",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(["product_id", "feature_id"], [Feature.product_id, Feature.id]),
        ForeignKeyConstraint(
            ["product_id", "release_id", "feature_id"],
            [ReleaseFeature.product_id, ReleaseFeature.release_id, ReleaseFeature.feature_id],
        ),
    )


class ReleaseChange(Base):
    """Append one transition for each actual change in planned release."""

    __tablename__ = "pbi_release_changes"
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    product_id: Mapped[UUID]
    pbi_id: Mapped[UUID]
    previous_release_id: Mapped[UUID | None]
    release_id: Mapped[UUID | None]
    changed_by: Mapped[UUID] = mapped_column(ForeignKey("accounts.id"))
    changed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.clock_timestamp()
    )
    __table_args__ = (
        ForeignKeyConstraint(["product_id", "pbi_id"], [Pbi.product_id, Pbi.id]),
        ForeignKeyConstraint(
            ["product_id", "previous_release_id"], [Release.product_id, Release.id]
        ),
        ForeignKeyConstraint(["product_id", "release_id"], [Release.product_id, Release.id]),
    )


class PbiSpecification(Base):
    """The revision covers the entire specification including task links."""

    __tablename__ = "pbi_specifications"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    product_id: Mapped[UUID]
    pbi_id: Mapped[UUID]
    revision: Mapped[int]
    goal: Mapped[str] = mapped_column(Text)
    scope: Mapped[str] = mapped_column(Text)
    rules: Mapped[str] = mapped_column(Text)
    examples: Mapped[str] = mapped_column(Text)
    questions: Mapped[str] = mapped_column(Text)
    __table_args__ = (
        UniqueConstraint("product_id", "pbi_id"),
        ForeignKeyConstraint(["product_id", "pbi_id"], [Pbi.product_id, Pbi.id]),
    )


class SpecificationVersion(Base):
    """Append-only copies. Legacy baselines have no trustworthy author or save time."""

    __tablename__ = "specification_versions"
    spec_id: Mapped[UUID] = mapped_column(ForeignKey(PbiSpecification.id), primary_key=True)
    revision: Mapped[int] = mapped_column(primary_key=True)
    actor_id: Mapped[UUID | None] = mapped_column(ForeignKey("accounts.id"))
    saved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    snapshot: Mapped[str] = mapped_column(Text)
    __table_args__ = (
        CheckConstraint("(actor_id IS NULL) = (saved_at IS NULL)", name="ck_version_attribution"),
    )


class Criterion(Base):
    """Position provides a readable number, while links always use the ID."""

    __tablename__ = "pbi_criteria"
    spec_id: Mapped[UUID] = mapped_column(ForeignKey(PbiSpecification.id), primary_key=True)
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    position: Mapped[int]
    text: Mapped[str] = mapped_column(Text)
    __table_args__ = (UniqueConstraint("spec_id", "position"),)


class Task(Base):
    """An optional decomposition that inherits its parent's release."""

    __tablename__ = "pbi_tasks"
    retirement_id: Mapped[UUID | None] = mapped_column(ForeignKey(Retirement.id))
    sort_index: Mapped[int | None]
    spec_id: Mapped[UUID] = mapped_column(ForeignKey(PbiSpecification.id), primary_key=True)
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    name: Mapped[str] = mapped_column(String(120))
    change: Mapped[str] = mapped_column(Text)
    limits: Mapped[str] = mapped_column(Text)


class TaskBlocker(Base):
    """Task identity follows a move. This report never changes execution status."""

    __tablename__ = "task_blockers"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    spec_id: Mapped[UUID]
    task_id: Mapped[UUID]
    text: Mapped[str] = mapped_column(Text)
    actor_id: Mapped[UUID] = mapped_column(ForeignKey("accounts.id"))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.clock_timestamp()
    )
    resolution: Mapped[str | None] = mapped_column(Text)
    resolved_by: Mapped[UUID | None] = mapped_column(ForeignKey("accounts.id"))
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    __table_args__ = (
        ForeignKeyConstraint(["spec_id", "task_id"], [Task.spec_id, Task.id], onupdate="CASCADE"),
        Index("ix_blocker_task", "spec_id", "task_id"),
        CheckConstraint(
            "(resolved_at IS NULL) = (resolved_by IS NULL) AND (resolved_at IS NULL) = (resolution IS NULL)",
            name="ck_blocker_resolution",
        ),
    )


class TaskCriterion(Base):
    """Both ends of a link must belong to this specification."""

    __tablename__ = "task_criteria"
    spec_id: Mapped[UUID] = mapped_column(primary_key=True)
    task_id: Mapped[UUID] = mapped_column(primary_key=True)
    criterion_id: Mapped[UUID] = mapped_column(primary_key=True)
    __table_args__ = (
        ForeignKeyConstraint(["spec_id", "task_id"], [Task.spec_id, Task.id]),
        ForeignKeyConstraint(["spec_id", "criterion_id"], [Criterion.spec_id, Criterion.id]),
    )


class Sprint(NamedItem, Base):
    """A named selection of work across product branches."""

    __tablename__ = "sprints"
    goal: Mapped[str | None] = mapped_column(Text)
    start_date: Mapped[date | None]
    end_date: Mapped[date | None]
    capacity_minutes: Mapped[int | None]
    state: Mapped[Literal["planned", "active", "closed"]] = mapped_column(
        String(12), server_default="planned"
    )
    version: Mapped[int] = mapped_column(server_default="0")
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    started_by: Mapped[UUID | None]
    closure_record: Mapped[str | None] = mapped_column(Text)
    __table_args__ = (
        CheckConstraint("capacity_minutes > 0", name="ck_sprint_capacity"),
        CheckConstraint("start_date <= end_date", name="ck_sprint_dates"),
        CheckConstraint(
            "(state IN ('planned','active') AND closure_record IS NULL) OR (state='closed' AND closure_record IS NOT NULL)",
            name="ck_sprint_state",
        ),
    )


Index("uq_active_sprint", Sprint.product_id, unique=True, postgresql_where=Sprint.state == "active")


Index(
    "uq_sprints_product_name", Sprint.product_id, func.lower(func.btrim(Sprint.name)), unique=True
)


class SprintMembership(Base):
    """A PBI can belong to at most one planned sprint."""

    __tablename__ = "sprint_memberships"
    product_id: Mapped[UUID] = mapped_column(primary_key=True)
    pbi_id: Mapped[UUID] = mapped_column(primary_key=True)
    sprint_id: Mapped[UUID]
    __table_args__ = (
        ForeignKeyConstraint(["product_id", "pbi_id"], [Pbi.product_id, Pbi.id]),
        ForeignKeyConstraint(["product_id", "sprint_id"], [Sprint.product_id, Sprint.id]),
    )


class ExecutionEvent(Base):
    """The product lock serializes actions across one PBI and all its tasks."""

    __tablename__ = "execution_events"
    product_id: Mapped[UUID] = mapped_column(primary_key=True)
    pbi_id: Mapped[UUID] = mapped_column(primary_key=True)
    version: Mapped[int] = mapped_column(primary_key=True, autoincrement=False)
    task_id: Mapped[UUID | None]
    actor_id: Mapped[UUID] = mapped_column(ForeignKey("accounts.id"))
    occurred_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.clock_timestamp()
    )
    spec_revision: Mapped[int]
    policy_revision: Mapped[int | None]
    action: Mapped[Action] = mapped_column(String)
    previous: Mapped[Stage] = mapped_column(String)
    result: Mapped[Stage] = mapped_column(String)
    parent_before: Mapped[Stage] = mapped_column(String)
    parent_after: Mapped[Stage] = mapped_column(String)
    reason: Mapped[str | None] = mapped_column(String)
    __table_args__ = (ForeignKeyConstraint(["product_id", "pbi_id"], [Pbi.product_id, Pbi.id]),)


class IdeaVersion(Base):
    """Append-only idea history, serialized by the product lock."""

    __tablename__ = "idea_versions"
    product_id: Mapped[UUID] = mapped_column(ForeignKey("products.id"), primary_key=True)
    id: Mapped[UUID] = mapped_column(primary_key=True)
    revision: Mapped[int] = mapped_column(primary_key=True)
    author_id: Mapped[UUID]
    actor_id: Mapped[UUID]
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.clock_timestamp()
    )
    action: Mapped[str] = mapped_column(String(12))
    title: Mapped[str] = mapped_column(String(120))
    source: Mapped[str] = mapped_column(String(240))
    context: Mapped[str] = mapped_column(Text)
    pbi_id: Mapped[UUID | None]
    created_in: Mapped[UUID | None]
    __table_args__ = (
        ForeignKeyConstraint(
            ["product_id", "pbi_id"], [Pbi.product_id, Pbi.id], name="fk_idea_outcome"
        ),
    )


type AssociationKind = Literal["implements", "related"]


class PullRequestAssociation(Base):
    """A PR points at one PBI or one task, following the task when it moves."""

    __tablename__ = "pull_request_associations"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    product_id: Mapped[UUID] = mapped_column(ForeignKey("products.id"))
    pbi_id: Mapped[UUID | None]
    spec_id: Mapped[UUID | None]
    task_id: Mapped[UUID | None]
    repository_id: Mapped[int] = mapped_column(BigInteger)
    number: Mapped[int] = mapped_column(BigInteger)
    kind: Mapped[AssociationKind] = mapped_column(String(10))
    __table_args__ = (
        ForeignKeyConstraint(["product_id", "pbi_id"], [Pbi.product_id, Pbi.id]),
        ForeignKeyConstraint(["spec_id", "task_id"], [Task.spec_id, Task.id], onupdate="CASCADE"),
        CheckConstraint(
            "(pbi_id IS NOT NULL AND spec_id IS NULL AND task_id IS NULL) OR (pbi_id IS NULL AND spec_id IS NOT NULL AND task_id IS NOT NULL)",
            name="ck_pr_association_target",
        ),
        CheckConstraint("repository_id > 0 AND number > 0", name="ck_pr_association_identity"),
        CheckConstraint("kind IN ('implements', 'related')", name="ck_pr_association_kind"),
        Index(
            "uq_pr_association_pbi",
            "product_id",
            "repository_id",
            "number",
            "pbi_id",
            unique=True,
            postgresql_where=text("pbi_id IS NOT NULL"),
        ),
        Index(
            "uq_pr_association_task",
            "product_id",
            "repository_id",
            "number",
            "spec_id",
            "task_id",
            unique=True,
            postgresql_where=text("task_id IS NOT NULL"),
        ),
    )


class BranchAssociation(Base):
    """A branch points at one PBI or one task, following the task when it moves."""

    __tablename__ = "branch_associations"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    product_id: Mapped[UUID] = mapped_column(ForeignKey("products.id"))
    pbi_id: Mapped[UUID | None]
    spec_id: Mapped[UUID | None]
    task_id: Mapped[UUID | None]
    repository_id: Mapped[int] = mapped_column(BigInteger)
    ref: Mapped[str] = mapped_column(String(255))
    verified_head: Mapped[str] = mapped_column(String(40))
    __table_args__ = (
        ForeignKeyConstraint(["product_id", "pbi_id"], [Pbi.product_id, Pbi.id]),
        ForeignKeyConstraint(["spec_id", "task_id"], [Task.spec_id, Task.id], onupdate="CASCADE"),
        CheckConstraint(
            "(pbi_id IS NOT NULL AND spec_id IS NULL AND task_id IS NULL) OR (pbi_id IS NULL AND spec_id IS NOT NULL AND task_id IS NOT NULL)",
            name="ck_branch_association_target",
        ),
        CheckConstraint(
            "repository_id > 0 AND length(ref) > 0", name="ck_branch_association_identity"
        ),
        Index(
            "uq_branch_association_pbi",
            "product_id",
            "repository_id",
            "ref",
            "pbi_id",
            unique=True,
            postgresql_where=text("pbi_id IS NOT NULL"),
        ),
        Index(
            "uq_branch_association_task",
            "product_id",
            "repository_id",
            "ref",
            "spec_id",
            "task_id",
            unique=True,
            postgresql_where=text("task_id IS NOT NULL"),
        ),
    )


class GitHubConnection(Base):
    """One selected installation and repository for a product."""

    __tablename__ = "github_connections"
    workspace_id: Mapped[UUID] = mapped_column(primary_key=True)
    product_id: Mapped[UUID] = mapped_column(primary_key=True)
    app_id: Mapped[int] = mapped_column(BigInteger)
    installation_id: Mapped[int] = mapped_column(BigInteger)
    repository_id: Mapped[int] = mapped_column(BigInteger)
    owner: Mapped[str] = mapped_column(String(100))
    repository: Mapped[str] = mapped_column(String(100))
    revision: Mapped[UUID]
    active: Mapped[bool]
    __table_args__ = (
        ForeignKeyConstraint(
            ["workspace_id", "product_id"], ["products.workspace_id", "products.id"]
        ),
        CheckConstraint(
            "app_id > 0 AND installation_id > 0 AND repository_id > 0",
            name="ck_github_connection_ids",
        ),
    )


class GitHubCredentialReference(Base):
    """Retain opaque references for future credential cleanup after membership ends."""

    __tablename__ = "github_credential_references"
    reference: Mapped[UUID] = mapped_column(primary_key=True)
    workspace_id: Mapped[UUID]
    product_id: Mapped[UUID]
    account_id: Mapped[UUID]
    authorization_revision: Mapped[UUID]
    __table_args__ = (
        UniqueConstraint(
            "workspace_id",
            "product_id",
            "account_id",
            "reference",
            name="uq_github_credential_scope",
        ),
    )


class GitHubAuthorization(Base):
    """One member's opaque credential reference and current authorization revision."""

    __tablename__ = "github_authorizations"
    workspace_id: Mapped[UUID] = mapped_column(primary_key=True)
    product_id: Mapped[UUID] = mapped_column(primary_key=True)
    account_id: Mapped[UUID] = mapped_column(primary_key=True)
    connection_revision: Mapped[UUID]
    github_user_id: Mapped[int] = mapped_column(BigInteger)
    credential_ref: Mapped[UUID]
    revision: Mapped[UUID]
    active: Mapped[bool]
    __table_args__ = (
        ForeignKeyConstraint(
            ["workspace_id", "product_id"],
            ["github_connections.workspace_id", "github_connections.product_id"],
        ),
        ForeignKeyConstraint(
            ["workspace_id", "product_id", "account_id", "credential_ref"],
            [
                "github_credential_references.workspace_id",
                "github_credential_references.product_id",
                "github_credential_references.account_id",
                "github_credential_references.reference",
            ],
        ),
        ForeignKeyConstraint(
            ["workspace_id", "account_id"],
            ["workspace_memberships.workspace_id", "workspace_memberships.account_id"],
            ondelete="CASCADE",
        ),
        CheckConstraint("github_user_id > 0", name="ck_github_authorization_user"),
    )


type PullRequestIntentState = Literal["pending", "stale", "canceled"]


class PullRequestIntent(Base):
    """An immutable authorized request; no provider pull request is implied."""

    __tablename__ = "pull_request_intents"
    id: Mapped[UUID] = mapped_column(primary_key=True)
    product_id: Mapped[UUID] = mapped_column(ForeignKey("products.id"))
    account_id: Mapped[UUID]
    pbi_id: Mapped[UUID]
    task_id: Mapped[UUID | None]
    repository_id: Mapped[int] = mapped_column(BigInteger)
    connection_revision: Mapped[UUID | None]
    authorization_revision: Mapped[UUID | None]
    head_ref: Mapped[str] = mapped_column(String(255))
    head_sha: Mapped[str] = mapped_column(String(40))
    base_ref: Mapped[str] = mapped_column(String(255))
    title: Mapped[str] = mapped_column(String(256))
    body: Mapped[str] = mapped_column(Text)
    kind: Mapped[AssociationKind] = mapped_column(String(10))
    state: Mapped[PullRequestIntentState] = mapped_column(String(10))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    __table_args__ = (
        CheckConstraint("repository_id > 0", name="ck_pr_intent_repository"),
        CheckConstraint("kind IN ('implements', 'related')", name="ck_pr_intent_kind"),
        CheckConstraint("state IN ('pending', 'stale', 'canceled')", name="ck_pr_intent_state"),
        Index(
            "uq_pr_intent_pending_target",
            "product_id",
            "repository_id",
            "head_ref",
            "base_ref",
            unique=True,
            postgresql_where=text("state = 'pending'"),
        ),
    )


type PullRequestOperationState = Literal["unknown", "blocked", "conflict", "created", "reconciled"]


class PullRequestOperation(Base):
    """Durable single-use claim and, when known, exact provider identity."""

    __tablename__ = "pull_request_operations"
    intent_id: Mapped[UUID] = mapped_column(ForeignKey("pull_request_intents.id"), primary_key=True)
    state: Mapped[PullRequestOperationState] = mapped_column(String(16))
    provider_id: Mapped[int | None] = mapped_column(BigInteger)
    number: Mapped[int | None] = mapped_column(BigInteger)
    __table_args__ = (
        CheckConstraint(
            "state IN ('unknown', 'blocked', 'conflict', 'created', 'reconciled')",
            name="ck_pr_operation_state",
        ),
        CheckConstraint(
            "(provider_id IS NULL AND number IS NULL) OR (provider_id IS NOT NULL AND number IS NOT NULL AND provider_id > 0 AND number > 0)",
            name="ck_pr_operation_identity",
        ),
    )


type GitHubConsentAction = Literal["select_repository", "authorize_user"]


class GitHubConsent(Base):
    """One-use session-bound state with an encrypted PKCE verifier."""

    __tablename__ = "github_consents"
    digest: Mapped[bytes] = mapped_column(primary_key=True)
    workspace_id: Mapped[UUID]
    product_id: Mapped[UUID]
    account_id: Mapped[UUID]
    session_id: Mapped[UUID]
    app_id: Mapped[int] = mapped_column(BigInteger)
    client_id: Mapped[str] = mapped_column(String(200))
    action: Mapped[GitHubConsentAction] = mapped_column(String(24))
    connection_revision: Mapped[UUID | None]
    authorization_revision: Mapped[UUID | None]
    key_id: Mapped[str] = mapped_column(String(64))
    verifier_ciphertext: Mapped[bytes]
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    __table_args__ = (
        ForeignKeyConstraint(
            ["workspace_id", "product_id"], ["products.workspace_id", "products.id"]
        ),
        CheckConstraint(
            "action IN ('select_repository', 'authorize_user')", name="ck_github_consent_action"
        ),
    )


class GitHubCredentialMaterial(Base):
    """Encrypted user credential bound to the immutable reference ledger."""

    __tablename__ = "github_credential_material"
    reference: Mapped[UUID] = mapped_column(
        ForeignKey("github_credential_references.reference"), primary_key=True
    )
    generation: Mapped[UUID]
    key_id: Mapped[str] = mapped_column(String(64))
    access_ciphertext: Mapped[bytes]
    refresh_ciphertext: Mapped[bytes | None]
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    refresh_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class GitHubPendingConsent(Base):
    """Short-lived encrypted OAuth result awaiting explicit confirmation."""

    __tablename__ = "github_pending_consents"
    id: Mapped[UUID] = mapped_column(primary_key=True)
    workspace_id: Mapped[UUID]
    product_id: Mapped[UUID]
    account_id: Mapped[UUID]
    session_id: Mapped[UUID]
    app_id: Mapped[int] = mapped_column(BigInteger)
    client_id: Mapped[str] = mapped_column(String(200))
    action: Mapped[GitHubConsentAction] = mapped_column(String(24))
    connection_revision: Mapped[UUID | None]
    authorization_revision: Mapped[UUID | None]
    key_id: Mapped[str] = mapped_column(String(64))
    ciphertext: Mapped[bytes]
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    __table_args__ = (
        ForeignKeyConstraint(
            ["workspace_id", "product_id"], ["products.workspace_id", "products.id"]
        ),
        CheckConstraint(
            "action IN ('select_repository', 'authorize_user')", name="ck_github_pending_action"
        ),
    )


class GitHubCredentialRefreshClaim(Base):
    """One durable refresh reservation for each credential generation."""

    __tablename__ = "github_credential_refresh_claims"
    reference: Mapped[UUID] = mapped_column(
        ForeignKey("github_credential_material.reference"), primary_key=True
    )
    generation: Mapped[UUID] = mapped_column(primary_key=True)
    claim_id: Mapped[UUID] = mapped_column(unique=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    status: Mapped[str] = mapped_column(String(16), server_default="unknown")
    __table_args__ = (
        CheckConstraint(
            "status IN ('pending', 'unknown', 'rate_limited', 'rejected', 'completed')",
            name="ck_github_refresh_claim_status",
        ),
    )

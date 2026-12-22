"""Single-use create claims and explicit recovery of uncertain outcomes."""

from typing import Annotated, Literal, Protocol
from uuid import UUID

from app.modules.products.public import Develop, require_decision
from app.modules.products.tree import branch_associations, pull_request_intents
from app.modules.products.tree.dependencies import OpenTreeWrite
from app.modules.products.tree.entities import (
    PullRequestAssociation,
    PullRequestIntent,
    PullRequestOperation,
    PullRequestOperationState,
)
from app.modules.products.tree.github_reconciliation import (
    ReconciliationCandidate,
    ReconciliationTarget,
    exact_candidate,
    provider_identity,
)
from app.modules.products.tree.github_write import Proposal
from app.modules.products.tree.pull_requests import Grant, ProviderUnavailable
from app.modules.products.tree.repositories import TreeWriter
from app.platform.exceptions import ConflictException
from fastapi import Depends
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select


class OperationConflict(ConflictException):
    """The reviewed operation cannot be safely changed."""

    code = "pull_request_operation_conflict"
    message = "The request cannot be reconciled with that pull request."


class Writer(branch_associations.Provider, Protocol):
    """Provider operations are bounded to the selected individual grant."""

    async def create(self, grant: Grant, proposal: Proposal) -> bytes | None:
        """Attempt one create, returning raw evidence only for a received response."""
        ...

    async def evidence(self, grant: Grant, number: int) -> bytes | None:
        """Read the exact user-selected provider pull request."""
        ...


def get_writer() -> Writer | None:
    """No production credentials or write-permission resolver are configured."""
    return None


type PullRequestWriter = Annotated[Writer | None, Depends(get_writer)]


class Confirmation(BaseModel, extra="forbid"):
    """The user explicitly authorizes the recorded intent to be sent once."""

    confirm: Literal[True]


class Selection(BaseModel, extra="forbid"):
    """An explicit choice after an uncertain result."""

    number: int = Field(gt=0, lt=2**63)
    confirm: Literal[True]


class OperationView(BaseModel):
    """Persisted state; unknown is never evidence that a PR was created."""

    model_config = ConfigDict(from_attributes=True)
    intent_id: UUID
    state: PullRequestOperationState
    provider_id: int | None
    number: int | None


class IntentStatus(BaseModel):
    """Read saved intent and operation without sending or retrying a provider request."""

    intent: pull_request_intents.IntentView
    operation: OperationView | None
    creation_available: bool


async def status(
    tree: TreeWriter, pbi: UUID, identifier: UUID, *, creation_available: bool
) -> IntentStatus:
    """Return only the caller's operation; a missing claim is not proof of non-delivery."""
    intent = await _owned(tree, pbi, identifier)
    operation = await tree.operation.db.get(PullRequestOperation, identifier)
    view = OperationView.model_validate(operation) if operation is not None else None
    return IntentStatus(
        intent=pull_request_intents.IntentView.model_validate(intent),
        operation=view,
        creation_available=creation_available,
    )


def _target(intent: PullRequestIntent) -> ReconciliationTarget:
    return ReconciliationTarget(
        intent.id, intent.repository_id, intent.head_ref, intent.head_sha, intent.base_ref
    )


def _matches_grant(intent: PullRequestIntent, grant: Grant) -> bool:
    return (
        grant.repository_id == intent.repository_id
        and grant.connection_revision == intent.connection_revision
        and grant.authorization_revision == intent.authorization_revision
    )


def _proposal(intent: PullRequestIntent) -> Proposal:
    return Proposal(intent.head_ref, intent.head_sha, intent.base_ref, intent.title, intent.body)


async def _owned(tree: TreeWriter, pbi: UUID, identifier: UUID) -> PullRequestIntent:
    await require_decision(tree.operation, tree.product.id, Develop(), human=True)
    return await pull_request_intents._owned(tree, pbi, identifier)


async def _attach(
    tree: TreeWriter, intent: PullRequestIntent, identity: ReconciliationCandidate
) -> bool:
    spec = await tree.find_specification(intent.pbi_id)
    spec_id = spec.id if intent.task_id is not None and spec is not None else None
    target = intent.pbi_id if intent.task_id is None else None
    db = tree.operation.db
    current = await db.scalar(
        select(PullRequestAssociation).where(
            PullRequestAssociation.product_id == intent.product_id,
            PullRequestAssociation.repository_id == intent.repository_id,
            PullRequestAssociation.number == identity.number,
            PullRequestAssociation.pbi_id == target,
            PullRequestAssociation.spec_id == spec_id,
            PullRequestAssociation.task_id == intent.task_id,
        )
    )
    if current is not None:
        return current.kind == intent.kind
    db.add(
        PullRequestAssociation(
            product_id=intent.product_id,
            repository_id=intent.repository_id,
            number=identity.number,
            pbi_id=target,
            spec_id=spec_id,
            task_id=intent.task_id,
            kind=intent.kind,
        )
    )
    return True


async def confirm(
    open_tree: OpenTreeWrite, pbi: UUID, identifier: UUID, writer: Writer | None
) -> OperationView:
    """Commit the claim first; repeated clicks return it without another POST."""
    async with open_tree() as tree:
        await _owned(tree, pbi, identifier)
        existing = await tree.operation.db.get(PullRequestOperation, identifier)
        if existing is not None:
            return OperationView.model_validate(existing)
        if writer is None:
            raise ProviderUnavailable()
        checked = await pull_request_intents.preflight(tree, pbi, identifier, writer)
        if checked.result != "ready":
            raise OperationConflict()
        operation = PullRequestOperation(intent_id=identifier, state="unknown")
        tree.operation.db.add(operation)
        await tree.operation.db.flush()
    return await _attempt(open_tree, pbi, identifier, writer)


async def _attempt(
    open_tree: OpenTreeWrite, pbi: UUID, identifier: UUID, writer: Writer
) -> OperationView:
    async with open_tree() as tree:
        intent = await _owned(tree, pbi, identifier)
        operation = await tree.operation.db.get(PullRequestOperation, identifier)
        assert operation is not None
        if operation.state != "unknown" or operation.provider_id is not None:
            return OperationView.model_validate(operation)
        checked = await pull_request_intents.preflight(tree, pbi, identifier, writer)
        if checked.result != "ready":
            operation.state = "blocked"
            return OperationView.model_validate(operation)
        grant = await branch_associations._grant(tree, pbi, intent.task_id, writer)
        if not _matches_grant(intent, grant):
            operation.state = "blocked"
            return OperationView.model_validate(operation)
        response = await writer.create(grant, _proposal(intent))
        if response is None:
            return OperationView.model_validate(operation)
        identity = provider_identity(response)
        if identity is None:
            return OperationView.model_validate(operation)
        operation.provider_id, operation.number = identity.provider_id, identity.number
        candidate = exact_candidate(_target(intent), response)
        if candidate != identity:
            operation.state = "conflict"
            return OperationView.model_validate(operation)
    return await _finish(open_tree, (pbi, identifier), identity, writer, reconciled=False)


async def _finish(
    open_tree: OpenTreeWrite,
    target: tuple[UUID, UUID],
    identity: ReconciliationCandidate,
    writer: Writer,
    *,
    reconciled: bool,
) -> OperationView:
    pbi, identifier = target
    async with open_tree() as tree:
        intent = await _owned(tree, pbi, identifier)
        operation = await tree.operation.db.get(PullRequestOperation, identifier)
        assert operation is not None
        if operation.state not in {"unknown", "conflict"}:
            return OperationView.model_validate(operation)
        if (operation.provider_id, operation.number) != (identity.provider_id, identity.number):
            raise OperationConflict()
        checked = await pull_request_intents.preflight(tree, pbi, identifier, writer)
        if checked.result != "ready" or not await _attach(tree, intent, identity):
            operation.state = "conflict"
        elif reconciled:
            operation.state = "reconciled"
        else:
            operation.state = "created"
        await tree.operation.db.flush()
        return OperationView.model_validate(operation)


async def reconcile(
    open_tree: OpenTreeWrite,
    pbi: UUID,
    identifier: UUID,
    selection: Selection,
    writer: Writer | None,
) -> OperationView:
    """Require a user's explicit choice; matching alone never implies creation."""
    async with open_tree() as tree:
        intent = await _owned(tree, pbi, identifier)
        if writer is None:
            raise ProviderUnavailable()
        operation = await tree.operation.db.get(PullRequestOperation, identifier)
        if operation is None or operation.state not in {"unknown", "conflict"}:
            raise OperationConflict()
        checked = await pull_request_intents.preflight(tree, pbi, identifier, writer)
        if checked.result != "ready":
            raise OperationConflict()
        grant = await branch_associations._grant(tree, pbi, intent.task_id, writer)
        if not _matches_grant(intent, grant):
            raise OperationConflict()
        response = await writer.evidence(grant, selection.number)
        candidate = exact_candidate(_target(intent), response) if response is not None else None
        if candidate is None or candidate.number != selection.number:
            raise OperationConflict()
        if operation.provider_id is not None and (operation.provider_id, operation.number) != (
            candidate.provider_id,
            candidate.number,
        ):
            raise OperationConflict()
        operation.provider_id, operation.number = candidate.provider_id, candidate.number
    return await _finish(open_tree, (pbi, identifier), candidate, writer, reconciled=True)

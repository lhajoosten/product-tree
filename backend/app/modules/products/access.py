"""Human decisions within a verified product write operation."""

from dataclasses import dataclass, replace
from typing import Literal
from uuid import UUID

from app.modules.identity.public import PermissionDenied
from app.modules.products.contracts import ProductRole
from app.modules.products.policy import ProductPolicy
from app.modules.products.repositories import (
    GrantReader,
    current_policy,
    lock_product,
    pinned_policy,
)
from app.modules.workspaces.public import WorkspaceOperation

type WorkDecision = Literal["review", "verify", "accept_or_reject"]


@dataclass(frozen=True)
class AssessWork:
    """Include every responsible human, including sponsors of delegated work."""

    decision: WorkDecision
    implementers: frozenset[UUID]
    independent: bool = False
    pbi_id: UUID | None = None


@dataclass(frozen=True)
class DecideBaseline:
    """Lock a proposal or decide a revision."""

    proposer: UUID
    independent: bool = False


@dataclass(frozen=True)
class ApproveOverride:
    """An override always needs another human, including in Solo mode."""

    requester: UUID
    implementers: frozenset[UUID]


@dataclass(frozen=True)
class Develop:
    """Start, record or submit human implementation work."""


type Decision = Develop | AssessWork | DecideBaseline | ApproveOverride

_WORK_ROLES: dict[WorkDecision, ProductRole] = {
    "review": "technical_reviewer",
    "verify": "verifier",
    "accept_or_reject": "product_approver",
}


def _require_independent(actor: UUID, implementers: frozenset[UUID]) -> None:
    """Unknown implementers cannot establish an independent decision."""
    if not implementers or actor in implementers:
        raise PermissionDenied()


def required_role(actor: UUID, decision: Decision) -> ProductRole:
    """Fail closed when independence cannot be established."""
    match decision:
        case Develop():
            return "developer"
        case AssessWork():
            if decision.independent:
                _require_independent(actor, decision.implementers)
            return _WORK_ROLES[decision.decision]
        case DecideBaseline():
            if decision.independent and actor == decision.proposer:
                raise PermissionDenied()
            return "baseline_approver"
        case ApproveOverride():
            _require_independent(actor, decision.implementers)
            if actor == decision.requester:
                raise PermissionDenied()
            return "technical_reviewer"


async def require_decision(
    op: WorkspaceOperation, product_id: UUID, decision: Decision, *, human: bool
) -> None:
    """Use only server-resolved actor kind and work facts within the current write transaction."""
    product = await lock_product(op, product_id, read=False)
    if not human:
        raise PermissionDenied()
    if isinstance(decision, (AssessWork, DecideBaseline)):
        if isinstance(decision, AssessWork) and decision.pbi_id is not None:
            pin = await pinned_policy(op, product_id, decision.pbi_id)
            rules = ProductPolicy.model_validate(pin.rules)
        else:
            rules = (await current_policy(op, product_id)).rules
        if rules.separation == "independent":
            decision = replace(decision, independent=True)
    role = required_role(op.access.account_id, decision)
    if role not in await GrantReader(op, product).effective():
        raise PermissionDenied()

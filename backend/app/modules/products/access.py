"""Human decisions within a verified product write operation."""

from dataclasses import dataclass
from enum import Enum, auto
from uuid import UUID

from app.modules.identity.public import PermissionDenied
from app.modules.products.contracts import ProductRole
from app.modules.products.repositories import GrantReader, lock_product
from app.modules.workspaces.public import WorkspaceOperation


class WorkDecision(Enum):
    """Decisions subject to the affected work's separation policy."""

    REVIEW = auto()
    VERIFY = auto()
    ACCEPT_OR_REJECT = auto()


@dataclass(frozen=True)
class AssessWork:
    """Include every responsible human, including sponsors of delegated work."""

    decision: WorkDecision
    implementers: frozenset[UUID]
    independent: bool = False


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

_WORK_ROLES = {
    WorkDecision.REVIEW: ProductRole.TECHNICAL_REVIEWER,
    WorkDecision.VERIFY: ProductRole.VERIFIER,
    WorkDecision.ACCEPT_OR_REJECT: ProductRole.PRODUCT_APPROVER,
}


def _require_independent(actor: UUID, implementers: frozenset[UUID]) -> None:
    """Unknown implementers cannot establish an independent decision."""
    if not implementers or actor in implementers:
        raise PermissionDenied()


def required_role(actor: UUID, decision: Decision) -> ProductRole:
    """Fail closed when independence cannot be established."""
    match decision:
        case Develop():
            return ProductRole.DEVELOPER
        case AssessWork():
            if decision.independent:
                _require_independent(actor, decision.implementers)
            return _WORK_ROLES[decision.decision]
        case DecideBaseline():
            if decision.independent and actor == decision.proposer:
                raise PermissionDenied()
            return ProductRole.BASELINE_APPROVER
        case ApproveOverride():
            _require_independent(actor, decision.implementers)
            if actor == decision.requester:
                raise PermissionDenied()
            return ProductRole.TECHNICAL_REVIEWER


async def require_decision(
    op: WorkspaceOperation, product_id: UUID, decision: Decision, *, human: bool
) -> None:
    """Use only server-resolved actor kind and work facts within the current write transaction."""
    product = await lock_product(op, product_id, read=False)
    if not human:
        raise PermissionDenied()
    role = required_role(op.access.account_id, decision)
    if role not in await GrantReader(op, product).effective():
        raise PermissionDenied()

"""Separation applies independently of the workspace role."""

from typing import get_args
from uuid import uuid4

import pytest
from app.modules.identity.public import PermissionDenied
from app.modules.products.access import (
    ApproveOverride,
    AssessWork,
    DecideBaseline,
    WorkDecision,
    required_role,
)
from app.modules.products.contracts import ProductRole


@pytest.mark.parametrize(
    ("decision", "role"),
    [
        ("review", "technical_reviewer"),
        ("verify", "verifier"),
        ("accept_or_reject", "product_approver"),
    ],
)
def test_separation(decision: WorkDecision, role: ProductRole) -> None:
    """Solo permits an explicit human self-decision, independent work does not."""
    actor, other = uuid4(), uuid4()
    people = frozenset({actor})
    assert required_role(actor, AssessWork(decision, people)) == role
    independent = AssessWork(decision, people, independent=True)
    assert required_role(other, independent) == role
    with pytest.raises(PermissionDenied):
        required_role(actor, independent)


def test_override_and_baseline() -> None:
    """The requester and worker are both excluded even in Solo mode."""
    actor, worker, other = uuid4(), uuid4(), uuid4()
    override = ApproveOverride(actor, frozenset({worker}))
    for excluded in (actor, worker):
        with pytest.raises(PermissionDenied):
            required_role(excluded, override)
    assert required_role(other, override) == "technical_reviewer"
    assert required_role(actor, DecideBaseline(actor)) == "baseline_approver"
    with pytest.raises(PermissionDenied):
        required_role(actor, DecideBaseline(actor, independent=True))
    with pytest.raises(PermissionDenied):
        required_role(other, ApproveOverride(actor, frozenset()))


@pytest.mark.parametrize("decision", get_args(WorkDecision.__value__))
def test_all_implementers_excluded(decision: WorkDecision) -> None:
    """Neither contributor can sign off independently, including a delegated work sponsor."""
    implementers = frozenset({uuid4(), uuid4()})
    for actor in implementers:
        with pytest.raises(PermissionDenied):
            required_role(actor, AssessWork(decision, implementers, independent=True))
    with pytest.raises(PermissionDenied):
        required_role(uuid4(), AssessWork(decision, frozenset(), independent=True))

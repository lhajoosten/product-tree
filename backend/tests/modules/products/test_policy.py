"""Policy defaults and input boundaries."""

from dataclasses import replace
from uuid import uuid4

import pytest
from app.modules.products.policy import (
    DEFAULT_POLICY,
    CriterionEvidence,
    HumanDecisions,
    ImplementationEvidence,
    ProductPolicy,
    acceptance_missing,
    release_authorized,
)
from app.modules.products.tree.schemas import EstimateEdit
from pydantic import ValidationError


def test_defaults() -> None:
    """An unconfigured product uses the agreed solo rules."""
    assert DEFAULT_POLICY.model_dump() == {
        "estimate": "optional",
        "review": "required",
        "criteria": "before_execution",
        "verification": "manual_or_automated",
        "separation": "solo",
        "pull_requests": "code_changes",
        "approvals": 1,
        "release_authorizations": 1,
    }


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("approvals", 0),
        ("approvals", True),
        ("release_authorizations", "2"),
        ("release_authorizations", -1),
        ("review", "automatic"),
        ("waive_checks", True),
    ],
)
def test_invalid_rules(field: str, value: object) -> None:
    """Counts are positive integers and extra switches cannot waive safeguards."""
    with pytest.raises(ValidationError):
        ProductPolicy.model_validate({**DEFAULT_POLICY.model_dump(), field: value})


@pytest.mark.parametrize("value", [0, -1, True, 0.5, "10", 2147483648])
def test_bad_minutes(value: object) -> None:
    """Only positive whole minutes fit the estimate column."""
    with pytest.raises(ValidationError):
        EstimateEdit.model_validate({"expected_minutes": None, "estimate_minutes": value})


NO_DECISIONS = HumanDecisions(frozenset(), frozenset())
ACTOR = uuid4()
SELF = HumanDecisions(frozenset({ACTOR}), frozenset({ACTOR}))


def test_implementation_evidence() -> None:
    """Optional requirements cannot turn a closed PR or failed check into evidence."""
    code = ImplementationEvidence(
        code_change=True,
        provider_allows=True,
        reviews=NO_DECISIONS,
        implementing_prs=(),
        alternative_evidence=True,
    )
    assert code.missing(DEFAULT_POLICY) == ["Technical approval", "Merged pull request"]
    research = replace(code, code_change=False, reviews=SELF)
    assert not research.missing(DEFAULT_POLICY)
    assert research.missing(DEFAULT_POLICY.model_copy(update={"pull_requests": "always"}))
    optional = DEFAULT_POLICY.model_copy(update={"review": "optional", "pull_requests": "optional"})
    assert not code.missing(optional)
    assert replace(code, alternative_evidence=False).missing(optional)
    assert replace(code, provider_allows=False).missing(optional)
    assert replace(code, implementing_prs=("merged_checks_passed", "closed")).missing(optional)
    assert replace(code, implementing_prs=("merged_checks_pending",)).missing(optional)
    assert not replace(code, implementing_prs=("merged_checks_passed",)).missing(optional)


def test_verification_methods() -> None:
    """Machine evidence alone cannot satisfy manual or combined requirements."""
    automated = CriterionEvidence(machine_verifiable=True, manual=NO_DECISIONS, automated=True)
    assert automated.satisfies(DEFAULT_POLICY)
    assert not replace(automated, method="both").satisfies(DEFAULT_POLICY)
    assert not automated.satisfies(
        DEFAULT_POLICY.model_copy(update={"verification": "manual_only"})
    )
    both = DEFAULT_POLICY.model_copy(update={"verification": "manual_and_automated"})
    assert not automated.satisfies(both)
    assert replace(automated, manual=SELF).satisfies(both)
    assert replace(automated, manual=SELF, machine_verifiable=False, automated=False).satisfies(
        both
    )


def test_distinct_human_decisions() -> None:
    """Even empty optional criteria require acceptance and release decisions stay separate."""
    actor, other = uuid4(), uuid4()
    one = frozenset([actor, actor])
    two = frozenset([actor, other])
    assert acceptance_missing(DEFAULT_POLICY, (), HumanDecisions(one, one)) == [
        "Acceptance criteria"
    ]
    policy = DEFAULT_POLICY.model_copy(
        update={"approvals": 2, "criteria": "optional", "release_authorizations": 2}
    )
    assert acceptance_missing(policy, (), HumanDecisions(one, one)) == ["Human product approval"]
    assert not acceptance_missing(policy, (), HumanDecisions(two, one))
    assert acceptance_missing(
        policy, (CriterionEvidence(False, NO_DECISIONS, False),), HumanDecisions(two, one)
    )
    assert not release_authorized(policy, all_accepted=True, candidate_owners=one)
    assert not release_authorized(policy, all_accepted=False, candidate_owners=two)
    assert release_authorized(policy, all_accepted=True, candidate_owners=two)


def test_apply_independence_during_review() -> None:
    """The same evidence remains available but only independent decisions count."""
    evidence = ImplementationEvidence(False, True, SELF, (), True)
    criterion = CriterionEvidence(False, SELF, False)
    assert not evidence.missing(DEFAULT_POLICY)
    assert not acceptance_missing(DEFAULT_POLICY, (criterion,), SELF)
    independent = DEFAULT_POLICY.model_copy(update={"separation": "independent"})
    assert evidence.missing(independent) == ["Technical approval"]
    assert acceptance_missing(independent, (criterion,), SELF) == [
        "Verification of every criterion",
        "Human product approval",
    ]
    assert not HumanDecisions(SELF.actors, frozenset()).eligible(independent)
    second = HumanDecisions(frozenset({ACTOR, uuid4()}), SELF.implementers)
    assert not replace(evidence, reviews=second).missing(independent)
    assert not acceptance_missing(independent, (replace(criterion, manual=second),), second)

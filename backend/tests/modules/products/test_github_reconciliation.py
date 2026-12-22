"""Only exact provider evidence is eligible for explicit reconciliation."""

import json
from uuid import uuid4

import pytest
from app.modules.products.tree.github_reconciliation import (
    ReconciliationCandidate,
    ReconciliationTarget,
    exact_candidate,
)


def test_exact_candidate_preserves_provider_identity() -> None:
    """Keep both provider identifiers for a matching target."""
    target = ReconciliationTarget(uuid4(), 31, "feature/work", "a" * 40, "main")
    evidence = {
        "id": 900,
        "number": 12,
        "head": {"ref": "feature/work", "sha": "a" * 40, "repo": {"id": 31}},
        "base": {"ref": "main", "sha": "b" * 40, "repo": {"id": 31}},
    }

    candidate = exact_candidate(target, json.dumps(evidence).encode())

    assert candidate == ReconciliationCandidate(provider_id=900, number=12)


@pytest.mark.parametrize(
    ("head_ref", "head_sha", "head_repo", "base_ref", "base_repo"),
    [
        ("feature/other", "a" * 40, 31, "main", 31),
        ("feature/work", "c" * 40, 31, "main", 31),
        ("feature/work", "a" * 40, 32, "main", 31),
        ("feature/work", "a" * 40, 31, "release/next", 31),
        ("feature/work", "a" * 40, 31, "main", 32),
    ],
)
def test_different_target_is_not_a_candidate(
    head_ref: str, head_sha: str, head_repo: int, base_ref: str, base_repo: int
) -> None:
    """Reject a pull request when any frozen target field differs."""
    target = ReconciliationTarget(uuid4(), 31, "feature/work", "a" * 40, "main")
    evidence = {
        "id": 900,
        "number": 12,
        "head": {"ref": head_ref, "sha": head_sha, "repo": {"id": head_repo}},
        "base": {"ref": base_ref, "sha": "b" * 40, "repo": {"id": base_repo}},
    }

    candidate = exact_candidate(target, json.dumps(evidence).encode())

    assert candidate is None


def test_malformed_evidence_is_not_a_candidate() -> None:
    """Incomplete responses must not become candidates."""
    target = ReconciliationTarget(uuid4(), 31, "feature/work", "a" * 40, "main")

    candidate = exact_candidate(target, b'{"number": 12}')

    assert candidate is None

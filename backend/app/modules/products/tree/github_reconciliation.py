"""Validate provider evidence before considering an explicit reconciliation choice.

An exact match is only a candidate: it does not prove that a lost create request
created this pull request. Association requires a separate authorized decision.
"""

from dataclasses import dataclass
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, ValidationError


class _Evidence(BaseModel):
    model_config = ConfigDict(strict=True, extra="ignore", hide_input_in_errors=True)


class _Repository(_Evidence):
    id: int = Field(gt=0, lt=2**63)


class _Ref(_Evidence):
    ref: str = Field(min_length=1, max_length=255)
    sha: str = Field(pattern=r"^[a-f0-9]{40}$")
    repo: _Repository | None


class _PullRequest(_Evidence):
    id: int = Field(gt=0, lt=2**63)
    number: int = Field(gt=0, lt=2**63)
    head: _Ref
    base: _Ref


class _TerminalPullRequest(_PullRequest):
    state: Literal["closed"]


@dataclass(frozen=True)
class ReconciliationTarget:
    """The frozen target and request whose evidence is being evaluated."""

    intent_id: UUID
    repository_id: int
    head_ref: str
    head_sha: str
    base_ref: str


@dataclass(frozen=True)
class ReconciliationCandidate:
    """Identity for display and explicit selection, not proof of creation."""

    provider_id: int
    number: int


def exact_candidate(
    target: ReconciliationTarget, response: bytes
) -> ReconciliationCandidate | None:
    """Reject malformed, cross-repository, different-head, and different-base data."""
    try:
        result = _PullRequest.model_validate_json(response)
    except ValidationError:
        return None
    if result.head.repo is None or result.base.repo is None:
        return None
    if result.head.repo.id != target.repository_id or result.base.repo.id != target.repository_id:
        return None
    if result.head.ref != target.head_ref or result.head.sha != target.head_sha:
        return None
    if result.base.ref != target.base_ref:
        return None
    return ReconciliationCandidate(provider_id=result.id, number=result.number)


class _Identity(_Evidence):
    id: int = Field(gt=0, lt=2**63)
    number: int = Field(gt=0, lt=2**63)


def provider_identity(response: bytes) -> ReconciliationCandidate | None:
    """Retain a syntactically valid returned identity even when the target differs."""
    try:
        identity = _Identity.model_validate_json(response)
    except ValidationError:
        return None
    return ReconciliationCandidate(provider_id=identity.id, number=identity.number)


def terminal_candidate(
    target: ReconciliationTarget, identity: ReconciliationCandidate, response: bytes
) -> bool:
    """Accept only a closed PR with the recorded identity and repository target."""
    try:
        result = _TerminalPullRequest.model_validate_json(response)
    except ValidationError:
        return False
    if result.head.repo is None or result.base.repo is None:
        return False
    return (
        result.id == identity.provider_id
        and result.number == identity.number
        and result.head.repo.id == target.repository_id
        and result.base.repo.id == target.repository_id
        and result.head.ref == target.head_ref
        and result.base.ref == target.base_ref
    )

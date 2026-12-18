"""Only a trusted evidence reader can supply a verified release review."""

from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from dataclasses import dataclass
from datetime import UTC, datetime
from uuid import UUID

from app.modules.authz.public import PermissionDenied
from app.modules.products.public import current_policy, release_authorized
from app.modules.products.tree.entities import Release
from app.modules.products.tree.exceptions import ReleaseBlocked
from app.modules.products.tree.repositories import TreeReader, TreeRows, TreeWriter
from app.modules.products.tree.schemas import (
    DeliveryRevision,
    Item,
    ReleaseAcceptance,
    ReleaseAssessment,
    ReleaseCandidate,
    ReleaseReview,
    ReviewFeature,
)


@dataclass(frozen=True)
class Verified:
    """All decision records verified for this candidate, including current Owners."""

    review: ReleaseReview
    owners: frozenset[UUID]


async def verified(tree: TreeReader, candidate: ReleaseCandidate) -> Verified | None:
    """Fail closed until the evidence and decision readers in #27, #86 and #93 exist."""
    return None


async def candidate(tree: TreeReader, row: Release) -> ReleaseCandidate:
    """Capture empty explicit branches as well as scheduled work."""
    return _scope(tree.product.id, row, await tree.snapshot(), await tree.release_versions())


def _scope(
    product_id: UUID, row: Release, rows: TreeRows, versions: dict[UUID, tuple[int, int]]
) -> ReleaseCandidate:
    return ReleaseCandidate(
        product_id=product_id,
        release=Item.model_validate(row),
        version=row.version,
        target_date=row.target_date,
        promise=row.promise,
        epics=sorted(
            [Item.model_validate(e) for e in rows.epics if row.id in rows.epic_scope.get(e.id, [])],
            key=lambda x: x.id,
        ),
        features=sorted(
            [
                ReviewFeature.model_validate(f)
                for f in rows.features
                if row.id in rows.feature_scope.get(f.id, [])
            ],
            key=lambda x: x.id,
        ),
        items=[
            DeliveryRevision(
                id=p.id,
                name=p.name,
                feature_id=p.feature_id,
                revision=versions[p.id][0],
                execution_version=versions[p.id][1],
            )
            for p in rows.pbis
            if p.release_id == row.id
        ],
    )


async def eligible(tree: TreeReader, row: Release) -> Verified | None:
    """Count only verified authorizations under the current policy."""
    if tree.operation.access.role != "owner" or await tree.hidden_members(row.id, sprint=False):
        return None
    scope = await candidate(tree, row)
    if not scope.items:
        return None
    facts = await verified(tree, scope)
    if facts is None or facts.review.candidate != scope:
        return None
    policy = await current_policy(tree.operation, tree.product.id)
    if policy.revision != facts.review.policy_revision:
        return None
    owners = facts.owners | {tree.operation.access.account_id}
    if not release_authorized(policy.rules, all_accepted=True, candidate_owners=owners):
        return None
    return Verified(facts.review, frozenset(owners))


async def assess(tree: TreeReader, identifier: UUID) -> ReleaseAssessment:
    """Offer the exact review or the immutable accepted record."""
    row = await tree.require_item(Release, identifier)
    if row.acceptance_record:
        return ReleaseAssessment(
            review=None, accepted=ReleaseAcceptance.model_validate_json(row.acceptance_record)
        )
    proof = await eligible(tree, row)
    return ReleaseAssessment(review=proof.review if proof else None, accepted=None)


async def accept(tree: TreeWriter, identifier: UUID, body: ReleaseReview) -> None:
    """Recheck under the exclusive product lock before accepting."""
    if tree.operation.access.role != "owner":
        raise PermissionDenied()
    row = await tree.require_item(Release, identifier)
    if row.acceptance_record:
        raise ReleaseBlocked()
    proof = await eligible(tree, row)
    if proof is None or proof.review != body:
        raise ReleaseBlocked()
    row.acceptance_record = ReleaseAcceptance(
        candidate=proof.review.candidate,
        evidence_id=body.evidence_id,
        policy_revision=body.policy_revision,
        actor_id=tree.operation.access.account_id,
        accepted_at=datetime.now(UTC),
        owners=sorted(proof.owners),
    ).model_dump_json()


@asynccontextmanager
async def protect(tree: TreeWriter) -> AsyncGenerator[None]:
    """Apply the same postcondition to normal edits, workspace recovery and undo."""
    locked = await tree.accepted_releases()
    yield
    await _check(tree, locked)


async def _check(tree: TreeWriter, locked: list[Release]) -> None:
    """Reject indirect scope changes, including rename, retirement, move and undo."""
    if not locked:
        return
    await tree.flush_release_scope()
    rows = await tree.snapshot()
    versions = await tree.release_versions()
    for row in locked:
        if not row.acceptance_record or row.retirement_id:
            raise ReleaseBlocked()
        approved = ReleaseAcceptance.model_validate_json(row.acceptance_record)
        if approved.candidate != _scope(tree.product.id, row, rows, versions):
            raise ReleaseBlocked()

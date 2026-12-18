"""Rules shared by product planning, implementation and acceptance."""

from dataclasses import dataclass
from typing import Annotated, Literal
from uuid import UUID

from app.modules.products.exceptions import StartRequirementsMissing
from pydantic import BaseModel, Field

type DecisionCount = Annotated[int, Field(strict=True, ge=1, le=2147483647)]
type StartRequirement = Literal["estimate", "criteria"]
type EstimateRule = Literal["optional", "before_planning", "before_execution"]


class ProductPolicy(BaseModel, frozen=True, extra="forbid"):
    """A complete rule set. No switch can waive provider checks or human acceptance."""

    estimate: EstimateRule
    review: Literal["optional", "required"]
    criteria: Literal["optional", "before_execution", "before_acceptance"]
    verification: Literal["manual_only", "manual_or_automated", "manual_and_automated"]
    separation: Literal["solo", "independent"]
    pull_requests: Literal["optional", "code_changes", "always"]
    approvals: DecisionCount
    release_authorizations: DecisionCount

    def start_missing(self, *, estimated: bool, criteria: bool) -> tuple[StartRequirement, ...]:
        """Report all requirements for the first start under this policy."""
        missing: list[StartRequirement] = []
        if self.estimate == "before_execution" and not estimated:
            missing.append("estimate")
        if self.criteria == "before_execution" and not criteria:
            missing.append("criteria")
        return tuple(missing)

    def require_start(self, *, estimated: bool, criteria: bool) -> None:
        """Planning-only rules do not block direct work."""
        if self.start_missing(estimated=estimated, criteria=criteria):
            raise StartRequirementsMissing()


DEFAULT_POLICY = ProductPolicy(
    estimate="optional",
    review="required",
    criteria="before_execution",
    verification="manual_or_automated",
    separation="solo",
    pull_requests="code_changes",
    approvals=1,
    release_authorizations=1,
)


class PolicyVersion(BaseModel, frozen=True, extra="forbid"):
    """Revision zero is the original policy for a newly created product."""

    revision: int = Field(strict=True, ge=0)
    rules: ProductPolicy


@dataclass(frozen=True)
class HumanDecisions:
    """Current authorized human decisions for one scope and revision, before separation."""

    actors: frozenset[UUID]
    implementers: frozenset[UUID]

    def eligible(self, rules: ProductPolicy) -> frozenset[UUID]:
        """Reassess earlier self-decisions without deleting the original evidence."""
        if rules.separation == "solo":
            return self.actors
        if not self.implementers:
            return frozenset()
        return self.actors - self.implementers


@dataclass(frozen=True)
class CriterionEvidence:
    """Only trusted, matching evidence for this criterion and revision belongs here."""

    machine_verifiable: bool
    manual: HumanDecisions
    automated: bool
    method: Literal["either", "manual", "automated", "both"] = "either"

    def satisfies(self, rules: ProductPolicy) -> bool:
        """A criterion can tighten the product requirement, never relax it."""
        manual = bool(self.manual.eligible(rules))
        automated = self.machine_verifiable and self.automated
        if rules.verification == "manual_only":
            return manual and self.method not in ("automated", "both")
        if self.method == "both" or (
            rules.verification == "manual_and_automated" and self.machine_verifiable
        ):
            return manual and automated
        if self.method == "manual":
            return manual
        if self.method == "automated":
            return automated
        return manual or automated


@dataclass(frozen=True)
class ImplementationEvidence:
    """Current provider and review results. Exclude Related links and stale revisions."""

    code_change: bool
    provider_allows: bool
    reviews: HumanDecisions
    implementing_prs: tuple[
        Literal["pending", "closed", "merged_checks_pending", "merged_checks_passed"], ...
    ]
    alternative_evidence: bool

    def missing(self, rules: ProductPolicy) -> list[str]:
        """Every implementing PR must pass, even with optional review and PRs."""
        missing = []
        if not self.provider_allows:
            missing.append("Provider protections")
        if rules.review == "required" and not self.reviews.eligible(rules):
            missing.append("Technical approval")
        if self.implementing_prs:
            if any(state != "merged_checks_passed" for state in self.implementing_prs):
                missing.append("Merged implementing pull requests with passing checks")
        elif rules.pull_requests == "always" or (
            rules.pull_requests == "code_changes" and self.code_change
        ):
            missing.append("Merged pull request")
        elif not self.alternative_evidence:
            missing.append("Versioned alternative evidence")
        return missing


def acceptance_missing(
    rules: ProductPolicy, criteria: tuple[CriterionEvidence, ...], human_approvers: HumanDecisions
) -> list[str]:
    """Count only eligible human approvals of the reviewed revision, separately from review."""
    missing = []
    if not criteria and rules.criteria != "optional":
        missing.append("Acceptance criteria")
    if any(not criterion.satisfies(rules) for criterion in criteria):
        missing.append("Verification of every criterion")
    if len(human_approvers.eligible(rules)) < rules.approvals:
        missing.append("Human product approval")
    return missing


def release_authorized(
    rules: ProductPolicy, *, all_accepted: bool, candidate_owners: frozenset[UUID]
) -> bool:
    """Count current Owners authorizing this exact candidate. Delivery still needs confirmation."""
    return all_accepted and len(candidate_owners) >= rules.release_authorizations

"""Product management failures."""

from typing import final

from app.platform.exceptions import ConflictException


@final
class ProductNameTaken(ConflictException):
    """The name is already in use in this workspace."""

    code = "product_name_taken"
    message = "This workspace already has a product with that name."


@final
class PolicyChanged(ConflictException):
    """Another writer changed the rules or the set of affected work."""

    code = "policy_changed"
    message = "The policy or affected work changed. Reload and review before saving."


@final
class StartRequirementsMissing(ConflictException):
    """The PBI does not meet its first-start conditions."""

    code = "start_requirements_missing"
    message = "Check the PBI estimate and acceptance criteria before starting."

"""Product management failures."""

from app.platform.exceptions import ApplicationException, Definition, FailureContext


class ProductNameTaken(ApplicationException[FailureContext]):
    """The selected workspace already has a product with this name."""

    definition = Definition(code="product_name_taken", category="conflict", retryable=False)

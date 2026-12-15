"""Product management failures."""

from typing import final

from app.platform.exceptions import ConflictException


@final
class ProductNameTaken(ConflictException):
    """The name is already in use in this workspace."""

    code = "product_name_taken"
    message = "This workspace already has a product with that name."

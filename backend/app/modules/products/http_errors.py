"""HTTP projections of product failures."""

from functools import partial
from typing import Literal

from app.modules.identity.http_errors import identity_responses
from app.modules.products.exceptions import ProductNameTaken
from app.platform.http.errors import Binding, Problem


class ProductNameTakenProblem(Problem):
    """The name is already in use in this workspace."""

    code: Literal["product_name_taken"]


product_bindings = (
    Binding(
        ProductNameTaken,
        ProductNameTakenProblem,
        "This workspace already has a product with that name.",
    ),
)

product_responses = partial(identity_responses, additional=product_bindings)

"""Fail-closed contracts for an unwired connection lifecycle."""

from uuid import UUID

import pytest
from app.main import create_app
from app.modules.products.tree.github_connections import (
    VerifiedRepository,
    VerifiedUserAuthorization,
)
from app.modules.products.tree.pull_requests import get_provider
from pydantic import ValidationError


@pytest.mark.parametrize("field", ["app_id", "installation_id", "repository_id"])
def test_invalid_selected_ids_are_rejected(field: str) -> None:
    """Nonpositive IDs cannot describe a verified repository."""
    values = {
        "workspace_id": UUID(int=1),
        "product_id": UUID(int=2),
        "app_id": 11,
        "installation_id": 17,
        "repository_id": 31,
        "owner": "acme",
        "repository": "widget",
    }
    values[field] = 0

    with pytest.raises(ValidationError):
        VerifiedRepository.model_validate(values)


@pytest.mark.parametrize("owner", ["", "../other", "host.example/path"])
def test_invalid_repository_paths_are_rejected(owner: str) -> None:
    """Untrusted names cannot introduce additional path segments."""
    with pytest.raises(ValidationError):
        VerifiedRepository(
            workspace_id=UUID(int=1),
            product_id=UUID(int=2),
            app_id=11,
            installation_id=17,
            repository_id=31,
            owner=owner,
            repository="widget",
        )


def test_credential_reference_is_not_in_repr_or_public_routes() -> None:
    """Credential references remain internal and the provider stays unavailable."""
    reference = UUID(int=9)
    proof = VerifiedUserAuthorization(
        workspace_id=UUID(int=1),
        product_id=UUID(int=2),
        account_id=UUID(int=3),
        app_id=11,
        installation_id=17,
        connection_revision=UUID(int=4),
        github_user_id=23,
        credential_ref=reference,
    )

    assert str(reference) not in repr(proof)
    assert get_provider() is None
    assert not any("github-connection" in path for path in create_app().openapi()["paths"])

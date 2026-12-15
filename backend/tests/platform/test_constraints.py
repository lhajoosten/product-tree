"""Map only a diagnosed, matching PostgreSQL unique violation."""

import asyncio
from types import SimpleNamespace

import pytest
from app.platform.persistence import translate_unique
from sqlalchemy.exc import IntegrityError


class DriverFailure(Exception):
    """Expose the driver diagnostics independently of the SQL and parameters."""

    def __init__(self, state: str, name: str | None) -> None:
        """Provide independent error and constraint names."""
        self.sqlstate = state
        if name:
            self.diag = SimpleNamespace(constraint_name=name)


def write(error: BaseException) -> None:
    """Propagate the failure through the persistence boundary."""
    with translate_unique("requested", LookupError):
        raise error


@pytest.mark.parametrize(
    ("state", "name"), [("23505", None), ("23503", "requested"), ("23505", "other")]
)
def test_unrelated_constraints(state: str, name: str | None) -> None:
    """A matching value in SQL, parameters or text never counts as diagnostics."""
    error = IntegrityError("requested", {"name": "requested"}, DriverFailure(state, name))
    with pytest.raises(IntegrityError) as caught:
        write(error)
    assert caught.value is error


def test_matched_constraint() -> None:
    """Preserve the driver failure for the owning transaction."""
    error = IntegrityError(None, None, DriverFailure("23505", "requested"))
    with pytest.raises(LookupError) as caught:
        write(error)
    assert caught.value.__cause__ is error


def test_cancelled_write() -> None:
    """Cancellation still reaches the operation."""
    with pytest.raises(asyncio.CancelledError):
        write(asyncio.CancelledError())

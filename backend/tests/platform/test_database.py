"""Regression tests for database transaction failure handling."""

import asyncio
from unittest.mock import patch

import pytest
from app.platform.database import DatabaseError, DataIntegrityError, transaction
from sqlalchemy.exc import DBAPIError, IntegrityError, OperationalError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import SessionTransaction


@pytest.mark.parametrize(
    ("driver_error", "expected_error"),
    [(IntegrityError, DataIntegrityError), (OperationalError, DatabaseError)],
)
def test_transaction_translates_commit_failure(
    driver_error: type[DBAPIError], expected_error: type[DatabaseError]
) -> None:
    """A failure during commit is translated and leaves the session rolled back."""

    async def run_operation() -> None:
        failure = driver_error(None, None, RuntimeError("Driver failed"))
        async with AsyncSession() as session:
            with (
                patch.object(SessionTransaction, "commit", side_effect=failure) as commit,
                pytest.raises(expected_error, match="Database") as raised,
            ):
                async with transaction(session):
                    assert session.in_transaction()

            commit.assert_called_once()
            assert type(raised.value) is expected_error
            assert raised.value.__cause__ is failure
            assert not session.in_transaction()

    asyncio.run(run_operation())

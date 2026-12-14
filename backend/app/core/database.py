"""SQLAlchemy sessions and transaction lifecycle."""

import logging
from asyncio import timeout
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager

from app.core.config import Settings, settings
from sqlalchemy import text
from sqlalchemy.exc import ArgumentError, DBAPIError, IntegrityError
from sqlalchemy.exc import TimeoutError as PoolTimeoutError
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, create_async_engine
from sqlalchemy.orm import DeclarativeBase


def create_database_engine(config: Settings) -> AsyncEngine:
    """Apply pool limits before startup without opening a connection."""
    try:
        return create_async_engine(
            config.database_url,
            pool_pre_ping=True,
            hide_parameters=True,
            pool_size=config.database_pool_size,
            max_overflow=config.database_max_overflow,
            pool_timeout=config.database_pool_timeout_seconds,
        )
    except ArgumentError, ValueError:
        # Dialect-specific option errors can include the rejected URL parameters.
        raise ValueError("Invalid DATABASE_URL connection options") from None


engine = create_database_engine(settings)
logger = logging.getLogger(__name__)


class DatabaseError(Exception):
    """The database could not complete an operation."""


class DataIntegrityError(DatabaseError):
    """The transaction violated a database integrity constraint."""


class Base(DeclarativeBase):
    """Base class for application ORM models."""


async def is_database_ready() -> bool:
    """Check that the application can acquire a connection and run a query."""
    try:
        async with (
            timeout(settings.database_readiness_timeout_seconds),
            engine.connect() as connection,
        ):
            await connection.execute(text("SELECT 1"))
    except DBAPIError, PoolTimeoutError, TimeoutError:
        return False

    return True


async def get_session() -> AsyncGenerator[AsyncSession]:
    """Yield a session and return its connection to the pool on exit."""
    async with AsyncSession(engine, expire_on_commit=False) as session:
        yield session


@asynccontextmanager
async def transaction(session: AsyncSession) -> AsyncGenerator[None]:
    """Commit a service operation on success or roll it back if it fails."""
    try:
        # Keep commit inside the exception boundary for deferred constraints.
        async with session.begin():
            yield
    except IntegrityError as error:
        raise DataIntegrityError("Database integrity constraint violated") from error
    except DBAPIError as error:
        logger.error(
            "Database transaction failed (driver error: %s, connection invalidated: %s)",
            type(error.orig).__name__,
            error.connection_invalidated,
        )
        raise DatabaseError("Database transaction failed") from error

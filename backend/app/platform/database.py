"""SQLAlchemy sessions and transaction lifecycle."""

from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from time import perf_counter

from anyio import fail_after
from app.platform.config import Settings, settings
from app.platform.exceptions import ApplicationException, Definition, FailureContext
from app.platform.observability.database import ObservedPool
from app.platform.observability.recorder import record_error, record_readiness
from app.platform.observability.schema import Error
from sqlalchemy import text
from sqlalchemy.exc import ArgumentError, DBAPIError, IntegrityError
from sqlalchemy.exc import TimeoutError as PoolTimeoutError
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.orm import DeclarativeBase


def create_database_engine(config: Settings) -> AsyncEngine:
    """Apply pool limits before startup without opening a connection."""
    try:
        return create_async_engine(
            config.database_url,
            poolclass=ObservedPool,
            pool_pre_ping=True,
            hide_parameters=True,
            pool_size=config.database_pool_size,
            max_overflow=config.database_max_overflow,
            pool_timeout=config.database_pool_timeout_seconds,
        )
    except ArgumentError, ValueError:
        # Dialect-specific option errors can include the rejected URL parameters.
        raise ValueError("Invalid DATABASE_URL connection options") from None


@asynccontextmanager
async def database_engine(config: Settings) -> AsyncGenerator[AsyncEngine]:
    """Dispose only the pool created for this invocation."""
    engine = create_database_engine(config)
    try:
        yield engine
    finally:
        await engine.dispose()


def session_factory(engine: AsyncEngine) -> async_sessionmaker[AsyncSession]:
    """Leave transaction control to the operation using each session."""
    return async_sessionmaker(engine, expire_on_commit=False)


class DatabaseContext(FailureContext):
    """Driver-independent state at the transaction boundary."""

    connection_invalidated: bool


class DatabaseError(ApplicationException[DatabaseContext]):
    """The database could not complete an operation."""

    description = "Database transaction failed"
    definition = Definition(code="database_error", category="internal", retryable=False)


class DataIntegrityError(DatabaseError):
    """The transaction violated a database integrity constraint."""

    description = "Database integrity constraint violated"
    definition = Definition(code="data_integrity", category="conflict", retryable=False)


class Base(DeclarativeBase):
    """Base class for application ORM models."""


async def is_database_ready(engine: AsyncEngine) -> bool:
    """Check that the application can acquire a connection and run a query."""
    started = perf_counter()
    try:
        # psycopg can await a server acknowledgement after the first cancellation.
        # Keep cancelling subsequent waits once the probe budget has expired.
        with fail_after(settings.database_readiness_timeout_seconds):
            async with engine.connect() as connection:
                await connection.execute(text("SELECT 1"))
                # SQLAlchemy shields close(), so finish the transaction inside the deadline.
                await connection.rollback()
    except (DBAPIError, PoolTimeoutError, TimeoutError) as failure:
        timed_out = isinstance(failure, (PoolTimeoutError, TimeoutError))
        record_error(
            Error(
                category="timeout" if timed_out else "dependency",
                code="database_readiness_timeout" if timed_out else "database_unavailable",
                handled=True,
            )
        )
        record_readiness(available=False, duration_ms=(perf_counter() - started) * 1000)
        return False

    record_readiness(available=True, duration_ms=(perf_counter() - started) * 1000)
    return True


@asynccontextmanager
async def transaction(session: AsyncSession) -> AsyncGenerator[None]:
    """Commit a service operation on success or roll it back if it fails."""
    try:
        # Keep commit inside the exception boundary for deferred constraints.
        async with session.begin():
            yield
    except DBAPIError as error:
        failure = DataIntegrityError if isinstance(error, IntegrityError) else DatabaseError
        raise failure(
            DatabaseContext(connection_invalidated=error.connection_invalidated)
        ) from error

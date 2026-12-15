"""Typed database resources shared within one ASGI lifespan."""

from collections.abc import AsyncGenerator
from dataclasses import dataclass
from typing import Annotated

from app.platform.database import DatabaseError, DataIntegrityError
from app.platform.exceptions import raises
from fastapi import Depends, Request
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker


@dataclass(frozen=True, slots=True)
class Database:
    """One pool for migrations, readiness and request sessions."""

    engine: AsyncEngine
    sessions: async_sessionmaker[AsyncSession]


async def get_database(request: Request) -> Database:
    """Resolve the current lifespan without falling back to another application."""
    database = getattr(request.state, "database", None)
    if not isinstance(database, Database):
        raise RuntimeError("Database requires an active application lifespan")
    return database


type RequestDatabase = Annotated[Database, Depends(get_database)]


@raises(DatabaseError, DataIntegrityError)
async def get_session(database: RequestDatabase) -> AsyncGenerator[AsyncSession]:
    """FastAPI caches this dependency for the request and closes it on exit."""
    async with database.sessions() as session:
        yield session

"""Web database dependencies."""

from collections.abc import AsyncGenerator

from app.platform.config import settings
from app.platform.database import (
    DatabaseError,
    DataIntegrityError,
    create_database_engine,
    session_factory,
)
from app.platform.exceptions import raises
from sqlalchemy.ext.asyncio import AsyncSession

engine = create_database_engine(settings)


@raises(DatabaseError, DataIntegrityError)
async def get_session() -> AsyncGenerator[AsyncSession]:
    """Yield a session and return its connection to the pool on exit."""
    async with session_factory(engine)() as session:
        yield session

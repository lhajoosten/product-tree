"""SQLAlchemy configuration and request-scoped sessions."""

from collections.abc import Iterator

from app.core.config import settings
from sqlalchemy import create_engine
from sqlalchemy.orm import DeclarativeBase, Session

engine = create_engine(settings.database_url, pool_pre_ping=True)


class Base(DeclarativeBase):
    """Base class for application ORM models."""


def get_session() -> Iterator[Session]:
    """Yield a session and return its connection to the pool on exit."""
    with Session(engine) as session:
        yield session

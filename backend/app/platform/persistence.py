"""Typed mechanics for caller-scoped statements in an existing transaction."""

from collections.abc import Callable, Generator, Iterable
from contextlib import contextmanager

from app.platform.database import Base
from sqlalchemy import Select, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession


class Reader:
    """Keep SQL and missing-result policy with the capability."""

    def __init__(self, session: AsyncSession) -> None:
        """Borrow the operation's session without owning its transaction."""
        self._session = session

    async def _optional[T](self, statement: Select[tuple[T]]) -> T | None:
        """Reject ambiguous matches instead of silently selecting the first."""
        return (await self._session.scalars(statement)).one_or_none()

    async def _required[T](
        self, statement: Select[tuple[T]], missing: Callable[[], Exception]
    ) -> T:
        """Fetch a non-null result or raise the capability's own failure."""
        value = await self._optional(statement)
        if value is None:
            raise missing()
        return value

    async def _exists[T](self, statement: Select[tuple[T]]) -> bool:
        """Let the database short-circuit a caller-scoped existence check."""
        return (await self._session.scalars(select(statement.exists()))).one()

    async def _list[T](self, statement: Select[tuple[T]]) -> list[T]:
        """Preserve ordering and filters from the supplied statement."""
        return list(await self._session.scalars(statement))


class Writer(Reader):
    """Stage or flush changes. Only the enclosing operation decides to commit."""

    def _add(self, entity: Base) -> None:
        self._session.add(entity)

    def _add_all(self, entities: Iterable[Base]) -> None:
        self._session.add_all(entities)

    async def _delete(self, entity: Base) -> None:
        await self._session.delete(entity)

    async def _flush(self) -> None:
        await self._session.flush()

    async def _refresh[T: Base](self, entity: T) -> T:
        await self._session.refresh(entity)
        return entity


@contextmanager
def translate_unique(constraint: str, failure: Callable[[], Exception]) -> Generator[None]:
    """Translate only the named immediate PostgreSQL violation before transaction exit."""
    try:
        yield
    except IntegrityError as error:
        original = error.orig
        diagnostic = getattr(original, "diag", None)
        if (
            getattr(original, "sqlstate", None) != "23505"
            or getattr(diagnostic, "constraint_name", None) != constraint
        ):
            raise
        raise failure() from error

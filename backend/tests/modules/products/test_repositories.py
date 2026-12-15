"""Reader and writer surfaces for a single authorized operation."""

import asyncio
from uuid import uuid4

from app.modules.identity.public import Role
from app.modules.products.dependencies import _reader, _writer
from app.modules.workspaces.public import WorkspaceAccess, WorkspaceOperation
from sqlalchemy.ext.asyncio import AsyncSession


def test_product_providers() -> None:
    """Use one borrowed session and expose no public session or write surface on reads."""

    async def run() -> None:
        async with AsyncSession() as session:
            access = WorkspaceAccess(
                workspace_id=uuid4(), account_id=uuid4(), workspace_name="Example", role=Role.OWNER
            )
            op = WorkspaceOperation(session, access)
            reader, writer = await _reader(op), await _writer(op)
            assert reader._session is writer._session is session
            for name in (
                "session",
                "db",
                "add",
                "delete",
                "flush",
                "refresh",
                "create_product",
                "_add",
                "_add_all",
                "_delete",
                "_flush",
                "_refresh",
            ):
                assert not hasattr(reader, name)

    asyncio.run(run())

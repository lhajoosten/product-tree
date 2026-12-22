"""Acquire the verified workspace transaction before locking the product."""

from collections.abc import AsyncGenerator, AsyncIterator, Awaitable, Callable
from contextlib import AbstractAsyncContextManager, asynccontextmanager
from typing import Annotated
from uuid import UUID

from app.modules.products.public import lock_product
from app.modules.products.tree import acceptance, mapping
from app.modules.products.tree.exceptions import ReleaseBlocked, SpecificationChanged
from app.modules.products.tree.repositories import TreeReader, TreeWriter
from app.modules.products.tree.schemas import Specification
from app.modules.workspaces.dependencies import (
    EditContent,
    OpenContentEdit,
    OpenContentRead,
    ReadContent,
)
from app.modules.workspaces.dependencies import OpenMemberWrite as OpenMemberWrite
from app.modules.workspaces.dependencies import OpenOwnerWrite as OpenOwnerWrite
from app.modules.workspaces.dependencies import open_member_write as open_member_write
from app.modules.workspaces.public import WorkspaceResourceNotFound
from app.platform.exceptions import raises
from fastapi import Depends


@raises(WorkspaceResourceNotFound)
async def _reader(product_id: UUID, op: ReadContent) -> TreeReader:
    return TreeReader(op, await lock_product(op, product_id, read=True))


@raises(WorkspaceResourceNotFound, ReleaseBlocked)
async def _writer(product_id: UUID, op: EditContent) -> AsyncIterator[TreeWriter]:
    tree = TreeWriter(op, await lock_product(op, product_id, read=False))
    async with acceptance.protect(tree):
        yield tree


type ReadTree = Annotated[TreeReader, Depends(_reader, scope="function")]
RecoveryAccess = EditContent

type EditTree = Annotated[TreeWriter, Depends(_writer, scope="function")]


type OpenTreeWrite = Callable[[], AbstractAsyncContextManager[TreeWriter]]


@raises(WorkspaceResourceNotFound, ReleaseBlocked)
async def _open_writer(product_id: UUID, open_edit: OpenContentEdit) -> OpenTreeWrite:
    """Reacquire authorization and product lock for each committed phase."""

    @asynccontextmanager
    async def open_writer() -> AsyncGenerator[TreeWriter]:
        async with open_edit() as op:
            tree = TreeWriter(op, await lock_product(op, product_id, read=False))
            async with acceptance.protect(tree):
                yield tree

    return open_writer


type OpenEditTree = Annotated[OpenTreeWrite, Depends(_open_writer)]


type ReadRevision = Callable[[int], Awaitable[Specification]]


@raises(WorkspaceResourceNotFound, SpecificationChanged)
async def _read_revision(
    product_id: UUID, pbi_id: UUID, open_read: OpenContentRead
) -> ReadRevision:
    """Bind the selected resource and recheck its saved revision on every invocation."""

    async def read(revision: int) -> Specification:
        async with open_read() as op:
            tree = await _reader(product_id, op)
            draft = mapping.specification(await tree.read_specification(pbi_id))
            if draft.revision != revision:
                raise SpecificationChanged()
            return draft

    return read


type ReadSpecification = Annotated[ReadRevision, Depends(_read_revision)]

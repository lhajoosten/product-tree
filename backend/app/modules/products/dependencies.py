"""Bind repositories to the existing permission-specific workspace transaction."""

from typing import Annotated
from uuid import UUID

from app.modules.identity.public import WorkspaceResourceNotFound
from app.modules.products.repositories import (
    GrantReader,
    GrantWriter,
    ProductReader,
    ProductWriter,
    lock_product,
)
from app.modules.workspaces.dependencies import EditContent, ListMembers, ManageMembers, ReadContent
from app.platform.exceptions import raises
from fastapi import Depends


async def _reader(op: ReadContent) -> ProductReader:
    return ProductReader(op)


async def _writer(op: EditContent) -> ProductWriter:
    return ProductWriter(op)


type ReadProducts = Annotated[ProductReader, Depends(_reader, scope="function")]
type WriteProducts = Annotated[ProductWriter, Depends(_writer, scope="function")]


@raises(WorkspaceResourceNotFound)
async def _own(product_id: UUID, op: ReadContent) -> GrantReader:
    return GrantReader(op, await lock_product(op, product_id, read=True))


@raises(WorkspaceResourceNotFound)
async def _directory(product_id: UUID, op: ListMembers) -> GrantReader:
    return GrantReader(op, await lock_product(op, product_id, read=True))


@raises(WorkspaceResourceNotFound)
async def _admin(product_id: UUID, op: ManageMembers) -> GrantWriter:
    return GrantWriter(op, await lock_product(op, product_id, read=False))


type OwnRoles = Annotated[GrantReader, Depends(_own, scope="function")]
type ReadGrants = Annotated[GrantReader, Depends(_directory, scope="function")]
type ManageGrants = Annotated[GrantWriter, Depends(_admin, scope="function")]

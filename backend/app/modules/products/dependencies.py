"""Bind repositories to the existing permission-specific workspace transaction."""

from typing import Annotated
from uuid import UUID

from app.modules.authz.public import PermissionDenied
from app.modules.products.policy import PolicyVersion
from app.modules.products.repositories import (
    GrantReader,
    GrantWriter,
    PolicyWriter,
    ProductReader,
    ProductWriter,
    current_policy,
    lock_product,
)
from app.modules.workspaces.dependencies import EditContent, ListMembers, ManageMembers, ReadContent
from app.modules.workspaces.public import WorkspaceResourceNotFound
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


@raises(WorkspaceResourceNotFound, PermissionDenied)
async def _policy(product_id: UUID, op: ManageMembers) -> PolicyWriter:
    return PolicyWriter(op, await lock_product(op, product_id, read=False))


type ManagePolicy = Annotated[PolicyWriter, Depends(_policy, scope="function")]


@raises(WorkspaceResourceNotFound)
async def _current_policy(product_id: UUID, op: ReadContent) -> PolicyVersion:
    await lock_product(op, product_id, read=True)
    return await current_policy(op, product_id)


type ReadPolicy = Annotated[PolicyVersion, Depends(_current_policy, scope="function")]

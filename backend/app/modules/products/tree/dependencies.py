"""Acquire the verified workspace transaction before locking the product."""

from typing import Annotated
from uuid import UUID

from app.modules.products.public import lock_product
from app.modules.products.tree.repositories import TreeReader, TreeWriter
from app.modules.workspaces.dependencies import EditContent, ReadContent
from fastapi import Depends


async def _reader(product_id: UUID, op: ReadContent) -> TreeReader:
    return TreeReader(op, await lock_product(op, product_id, read=True))


async def _writer(product_id: UUID, op: EditContent) -> TreeWriter:
    return TreeWriter(op, await lock_product(op, product_id, read=False))


type ReadTree = Annotated[TreeReader, Depends(_reader, scope="function")]
type EditTree = Annotated[TreeWriter, Depends(_writer, scope="function")]

"""Bind repositories to the existing permission-specific workspace transaction."""

from typing import Annotated

from app.modules.products.repositories import ProductReader, ProductWriter
from app.modules.workspaces.dependencies import EditContent, ReadContent
from fastapi import Depends


async def _reader(op: ReadContent) -> ProductReader:
    return ProductReader(op)


async def _writer(op: EditContent) -> ProductWriter:
    return ProductWriter(op)


type ReadProducts = Annotated[ProductReader, Depends(_reader, scope="function")]
type WriteProducts = Annotated[ProductWriter, Depends(_writer, scope="function")]

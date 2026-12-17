"""Explicitly register the capability tables for Alembic."""

from app.modules.authn import entities as authn
from app.modules.identity import entities as identity
from app.modules.products import entities as products
from app.modules.products.tree import entities as tree
from app.modules.workspaces import entities as workspaces
from app.platform.database import Base

ENTITY_MODULES = (identity, authn, products, tree, workspaces)
metadata = Base.metadata

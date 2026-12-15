"""Verify migration registration independently of the test process."""

import shutil
import subprocess
import sys
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[2]

CHECK = """
from pathlib import Path
from app.migrations.metadata import ENTITY_MODULES, metadata
from importlib import import_module

registered = set(metadata.tables)
modules = {
    ".".join(path.with_suffix("").parts)
    for path in Path("app/modules").rglob("entities.py")
}
for name in modules:
    import_module(name)
assert registered == set(metadata.tables), set(metadata.tables) - registered
assert modules == {module.__name__ for module in ENTITY_MODULES}
"""


def test_complete_metadata() -> None:
    """Discover missing registrations only after snapshotting Alembic tables."""
    subprocess.run([sys.executable, "-c", CHECK], cwd=BACKEND, check=True)


def test_missing_registration(tmp_path: Path) -> None:
    """An incidental import during collection cannot mask a missing registration."""
    shutil.copytree(BACKEND / "app", tmp_path / "app", ignore=shutil.ignore_patterns("__pycache__"))
    package = tmp_path / "app/modules/example"
    package.mkdir()
    (package / "__init__.py").touch()
    (package / "entities.py").write_text("""
from app.platform.database import Base
from sqlalchemy.orm import mapped_column, Mapped

class Example(Base):
    __tablename__ = "unregistered_table"
    id: Mapped[int] = mapped_column(primary_key=True)
""")
    result = subprocess.run(
        [sys.executable, "-c", CHECK], cwd=tmp_path, text=True, capture_output=True, check=False
    )
    assert result.returncode == 1
    assert "AssertionError: {'unregistered_table'}" in result.stderr

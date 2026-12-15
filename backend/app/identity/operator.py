"""Preserve the deployed operator command and register workspace foreign keys."""

from app.modules.identity.operator import main
from app.modules.workspaces import entities as entities

if __name__ == "__main__":
    main()

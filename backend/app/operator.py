"""Run identity commands with workspace foreign keys registered."""

from app.modules.identity.operator import main as main
from app.modules.workspaces import entities as entities

if __name__ == "__main__":
    main()

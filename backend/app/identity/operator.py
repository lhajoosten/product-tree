"""Preserve the deployed operator command and register workspace foreign keys."""

from app.modules.identity.operator import main
from app.workspaces import models as models

if __name__ == "__main__":
    main()

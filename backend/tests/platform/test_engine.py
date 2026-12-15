"""Engine ownership across independent command invocations."""

import asyncio
from unittest.mock import patch

import pytest
from app.platform.config import settings
from app.platform.database import database_engine
from sqlalchemy.ext.asyncio import AsyncEngine


def test_engine_ownership() -> None:
    """Dispose exactly once on success, failed work and cancellation."""

    async def run() -> None:
        async with database_engine(settings):
            pass
        for failure in (RuntimeError(), asyncio.CancelledError()):
            with pytest.raises(type(failure)) as caught:
                async with database_engine(settings):
                    raise failure
            assert caught.value is failure

    with patch.object(AsyncEngine, "dispose", autospec=True) as dispose:
        asyncio.run(run())
        assert dispose.await_count == 3
        assert len({call.args[0] for call in dispose.await_args_list}) == 3

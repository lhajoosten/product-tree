"""Unwired callback orchestration; production HTTP access is not enabled."""

from collections.abc import Callable
from contextlib import AbstractAsyncContextManager
from dataclasses import dataclass, field
from uuid import UUID

from app.modules.products.tree.github_consent import consume
from app.modules.products.tree.github_oauth import ExchangeRequest, GitHubOAuth
from app.modules.products.tree.github_pending import save
from app.modules.products.tree.github_secrets import GitHubSecretsUnavailable, configured_app
from app.modules.workspaces.public import WorkspaceOperation, browser_origin
from app.platform.config import settings
from pydantic import SecretStr

type OpenOperation = Callable[[], AbstractAsyncContextManager[WorkspaceOperation]]


@dataclass(frozen=True)
class CallbackInput:
    """Inputs obtained from the initiating session and fixed callback."""

    product_id: UUID
    session: SecretStr = field(repr=False)
    state: SecretStr = field(repr=False)
    code: SecretStr = field(repr=False)


async def complete(
    open_operation: OpenOperation, oauth: GitHubOAuth, request: CallbackInput
) -> UUID:
    """Commit one-use state, perform exchange, then recheck and save pending data."""
    app_id, client_id = configured_app()
    secret = settings.github_client_secret
    origin = browser_origin()
    if secret is None or origin is None:
        raise GitHubSecretsUnavailable()
    callback = origin + "/api/github/oauth/callback"
    async with open_operation() as op:
        consumed = await consume(op, request.product_id, request.session, request.state)
    tokens = await oauth.exchange(
        ExchangeRequest(client_id, secret, request.code, consumed.verifier, callback)
    )
    discovery = await oauth.discover(tokens.access, app_id)
    async with open_operation() as op:
        return await save(op, request.product_id, request.session, consumed, (tokens, discovery))

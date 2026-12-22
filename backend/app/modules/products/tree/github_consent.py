"""Unwired consent state and PKCE preparation; no external request or route."""

import base64
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from secrets import token_urlsafe
from uuid import UUID

from app.modules.authz.public import PermissionDenied
from app.modules.products.public import lock_product
from app.modules.products.tree.entities import (
    GitHubAuthorization,
    GitHubConnection,
    GitHubConsent,
    GitHubConsentAction,
)
from app.modules.products.tree.github_secrets import (
    GitHubSecretsUnavailable,
    ProtectionScope,
    configured_app,
    configured_key,
    seal,
    unseal,
)
from app.modules.workspaces.public import (
    WorkspaceOperation,
    WorkspaceResourceNotFound,
    current_session_binding,
    member_role,
)
from app.platform.exceptions import ConflictException
from pydantic import SecretStr
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

CONSENT_LIFETIME = timedelta(minutes=10)
VERIFIER_PURPOSE = b"github-pkce-verifier-v1"


class ConsentChanged(ConflictException):
    """The state is absent, expired, consumed, or no longer authorized."""

    code = "github_consent_changed"
    message = "GitHub authorization must be started again."


@dataclass(frozen=True)
class Started:
    """A state and PKCE challenge for a future same-origin initiation route."""

    state: SecretStr = field(repr=False)
    challenge: str
    expires_at: datetime


@dataclass(frozen=True)
class Consumed:
    """Secret verifier and reviewed context, never a verified GitHub grant."""

    verifier: SecretStr = field(repr=False)
    action: GitHubConsentAction
    connection_revision: UUID | None
    authorization_revision: UUID | None
    workspace_id: UUID
    product_id: UUID
    account_id: UUID
    session_id: UUID
    app_id: int
    client_id: str
    expires_at: datetime


def _optional_revision(value: UUID | None) -> bytes:
    if value is None:
        return b"\0"
    return b"\1" + value.bytes


def _extra(row: GitHubConsent) -> bytes:
    client = row.client_id.encode("utf-8")
    return (
        row.digest
        + row.app_id.to_bytes(8, "big")
        + len(client).to_bytes(2, "big")
        + client
        + row.action.encode("ascii")
        + b"\0"
        + _optional_revision(row.connection_revision)
        + _optional_revision(row.authorization_revision)
        + row.expires_at.astimezone(UTC).isoformat(timespec="microseconds").encode("ascii")
    )


def _scope(row: GitHubConsent) -> tuple[UUID, ...]:
    return row.workspace_id, row.product_id, row.account_id, row.session_id


async def _session(op: WorkspaceOperation, token: SecretStr) -> UUID:
    return await current_session_binding(op, token.get_secret_value())


async def current_revisions(
    op: WorkspaceOperation, product_id: UUID, action: GitHubConsentAction
) -> tuple[UUID | None, UUID | None]:
    """Recheck product, membership, App and selected revisions under the product lock."""
    await lock_product(op, product_id, read=False)
    role = await member_role(op, op.access.account_id)
    if role is None:
        raise WorkspaceResourceNotFound()
    if action == "select_repository" and role != "owner":
        raise PermissionDenied()
    connection = await op.db.get(
        GitHubConnection, (op.access.workspace_id, product_id), populate_existing=True
    )
    authorization = await op.db.get(
        GitHubAuthorization,
        (op.access.workspace_id, product_id, op.access.account_id),
        populate_existing=True,
    )
    if action == "authorize_user":
        if connection is None or not connection.active:
            raise ConsentChanged()
        app_id, _ = configured_app()
        if connection.app_id != app_id:
            raise ConsentChanged()
    connection_revision = connection.revision if connection is not None else None
    authorization_revision = authorization.revision if authorization is not None else None
    return connection_revision, authorization_revision


async def start(
    op: WorkspaceOperation,
    product_id: UUID,
    token: SecretStr,
    action: GitHubConsentAction,
    expected: tuple[UUID | None, UUID | None],
) -> Started:
    """Persist a session-bound one-use challenge under current access and revisions."""
    app_id, client_id = configured_app()
    session = await _session(op, token)
    if await current_revisions(op, product_id, action) != expected:
        raise ConsentChanged()
    state, verifier = token_urlsafe(32), token_urlsafe(64)
    digest = sha256(state.encode()).digest()
    key = configured_key()
    expires_at = datetime.now(UTC) + CONSENT_LIFETIME
    row = GitHubConsent(
        digest=digest,
        workspace_id=op.access.workspace_id,
        product_id=product_id,
        account_id=op.access.account_id,
        session_id=session,
        app_id=app_id,
        client_id=client_id,
        action=action,
        connection_revision=expected[0],
        authorization_revision=expected[1],
        key_id=key.identifier,
        verifier_ciphertext=b"",
        expires_at=expires_at,
    )
    scope = ProtectionScope(VERIFIER_PURPOSE, _scope(row), _extra(row))
    row.verifier_ciphertext = seal(key, scope, verifier.encode())
    op.db.add(row)
    challenge = (
        base64.urlsafe_b64encode(sha256(verifier.encode()).digest()).rstrip(b"=").decode("ascii")
    )
    return Started(SecretStr(state), challenge, expires_at)


async def consume(
    op: WorkspaceOperation, product_id: UUID, token: SecretStr, state: SecretStr
) -> Consumed:
    """Consume once in a committed transaction before any future token exchange."""
    app_id, client_id = configured_app()
    session = await _session(op, token)
    digest = sha256(state.get_secret_value().encode()).digest()
    row = await op.db.scalar(
        select(GitHubConsent).where(GitHubConsent.digest == digest).with_for_update()
    )
    if row is None or (row.workspace_id, row.product_id, row.account_id, row.session_id) != (
        op.access.workspace_id,
        product_id,
        op.access.account_id,
        session,
    ):
        raise ConsentChanged()
    if datetime.now(UTC) >= row.expires_at or (row.app_id, row.client_id) != (app_id, client_id):
        raise ConsentChanged()
    if await current_revisions(op, product_id, row.action) != (
        row.connection_revision,
        row.authorization_revision,
    ):
        raise ConsentChanged()
    scope = ProtectionScope(VERIFIER_PURPOSE, _scope(row), _extra(row))
    plaintext = unseal(configured_key(), row.key_id, scope, row.verifier_ciphertext)
    try:
        verifier = plaintext.decode("ascii")
    except UnicodeDecodeError:
        raise GitHubSecretsUnavailable() from None
    result = Consumed(
        SecretStr(verifier),
        row.action,
        row.connection_revision,
        row.authorization_revision,
        row.workspace_id,
        row.product_id,
        row.account_id,
        row.session_id,
        row.app_id,
        row.client_id,
        row.expires_at,
    )
    await op.db.delete(row)
    return result


async def state_scope(db: AsyncSession, state: SecretStr) -> tuple[UUID, UUID] | None:
    """Locate a possible callback scope; consume still verifies its initiating session."""
    digest = sha256(state.get_secret_value().encode()).digest()
    row = (
        await db.execute(
            select(GitHubConsent.workspace_id, GitHubConsent.product_id).where(
                GitHubConsent.digest == digest
            )
        )
    ).one_or_none()
    return (row.workspace_id, row.product_id) if row is not None else None

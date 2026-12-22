"""Encrypted one-use OAuth results for a later explicit confirmation.

Callers must not hold a pending transaction over external I/O. A final claim
may commit atomically with local authorization changes.
"""

import json
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Literal
from uuid import UUID, uuid4

from app.modules.authz.public import PermissionDenied
from app.modules.products.public import lock_product
from app.modules.products.tree.entities import GitHubConsentAction, GitHubPendingConsent
from app.modules.products.tree.github_consent import ConsentChanged, Consumed, current_revisions
from app.modules.products.tree.github_oauth import Candidate, Discovery, Tokens
from app.modules.products.tree.github_secrets import (
    ProtectionScope,
    configured_app,
    configured_key,
    seal,
    unseal,
)
from app.modules.workspaces.public import WorkspaceOperation, current_session_binding
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, SecretStr, ValidationError
from sqlalchemy import delete, select

PENDING_LIFETIME = timedelta(minutes=10)
PURPOSE = b"github-pending-consent-v1"


class _Candidate(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid", hide_input_in_errors=True)
    installation_id: int = Field(gt=0, lt=2**63)
    repository_id: int = Field(gt=0, lt=2**63)
    owner: str = Field(min_length=1, max_length=100)
    repository: str = Field(min_length=1, max_length=100)


class _Payload(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid", hide_input_in_errors=True)
    access: str = Field(min_length=1, repr=False)
    refresh: str = Field(min_length=1, repr=False)
    access_expires_at: AwareDatetime
    refresh_expires_at: AwareDatetime
    user_id: int = Field(gt=0, lt=2**63)
    login: str = Field(min_length=1, max_length=100)
    candidates: list[_Candidate]


@dataclass(frozen=True)
class PendingResult:
    """Private, verified data for the future confirmation phase."""

    tokens: Tokens = field(repr=False)
    discovery: Discovery
    action: GitHubConsentAction
    connection_revision: UUID | None
    authorization_revision: UUID | None


def _scope(row: GitHubPendingConsent) -> ProtectionScope:
    extra = json.dumps(
        [
            row.app_id,
            row.client_id,
            row.action,
            str(row.connection_revision),
            str(row.authorization_revision),
            row.expires_at.astimezone(UTC).isoformat(timespec="microseconds"),
        ],
        separators=(",", ":"),
        ensure_ascii=True,
    ).encode("ascii")
    return ProtectionScope(
        PURPOSE, (row.id, row.workspace_id, row.product_id, row.account_id, row.session_id), extra
    )


async def _validate(op: WorkspaceOperation, row: GitHubPendingConsent, token: SecretStr) -> None:
    session = await current_session_binding(op, token.get_secret_value())
    app_id, client_id = configured_app()
    if (row.workspace_id, row.account_id, row.session_id, row.app_id, row.client_id) != (
        op.access.workspace_id,
        op.access.account_id,
        session,
        app_id,
        client_id,
    ) or row.expires_at <= datetime.now(UTC):
        raise ConsentChanged()
    if await current_revisions(op, row.product_id, row.action) != (
        row.connection_revision,
        row.authorization_revision,
    ):
        raise ConsentChanged()


async def save(
    op: WorkspaceOperation,
    product_id: UUID,
    token: SecretStr,
    consent: Consumed,
    result: tuple[Tokens, Discovery],
) -> UUID:
    """Persist a freshly verified result only while consent authority is current."""
    tokens, discovery = result
    session = await current_session_binding(op, token.get_secret_value())
    app_id, client_id = configured_app()
    if (
        consent.workspace_id,
        consent.product_id,
        consent.account_id,
        consent.session_id,
        consent.app_id,
        consent.client_id,
    ) != (op.access.workspace_id, product_id, op.access.account_id, session, app_id, client_id):
        raise ConsentChanged()
    key = configured_key()
    expires = min(
        datetime.now(UTC) + PENDING_LIFETIME,
        consent.expires_at,
        tokens.expires_at,
        tokens.refresh_expires_at,
    )
    row = GitHubPendingConsent(
        id=uuid4(),
        workspace_id=op.access.workspace_id,
        product_id=product_id,
        account_id=op.access.account_id,
        session_id=session,
        app_id=app_id,
        client_id=client_id,
        action=consent.action,
        connection_revision=consent.connection_revision,
        authorization_revision=consent.authorization_revision,
        key_id=key.identifier,
        ciphertext=b"",
        expires_at=expires,
    )
    await _validate(op, row, token)
    payload = _Payload(
        access=tokens.access.get_secret_value(),
        refresh=tokens.refresh.get_secret_value(),
        access_expires_at=tokens.expires_at,
        refresh_expires_at=tokens.refresh_expires_at,
        user_id=discovery.user_id,
        login=discovery.login,
        candidates=[
            _Candidate(
                installation_id=c.installation_id,
                repository_id=c.repository_id,
                owner=c.owner,
                repository=c.repository,
            )
            for c in discovery.candidates
        ],
    )
    row.ciphertext = seal(key, _scope(row), payload.model_dump_json().encode())
    op.db.add(row)
    return row.id


async def inspect_pending(
    op: WorkspaceOperation, product_id: UUID, token: SecretStr, pending_id: UUID
) -> PendingResult:
    """Read and authenticate a pending result without consuming it."""
    row = await op.db.scalar(
        select(GitHubPendingConsent).where(GitHubPendingConsent.id == pending_id).with_for_update()
    )
    if row is None or row.product_id != product_id:
        raise ConsentChanged()
    await _validate(op, row, token)
    try:
        payload = _Payload.model_validate_json(
            unseal(configured_key(), row.key_id, _scope(row), row.ciphertext)
        )
    except ValidationError:
        raise ConsentChanged() from None
    if payload.access_expires_at <= datetime.now(UTC) or payload.refresh_expires_at <= datetime.now(
        UTC
    ):
        raise ConsentChanged()
    result = PendingResult(
        Tokens(
            SecretStr(payload.access),
            SecretStr(payload.refresh),
            payload.access_expires_at,
            payload.refresh_expires_at,
        ),
        Discovery(
            payload.user_id,
            payload.login,
            tuple(
                Candidate(c.installation_id, c.repository_id, c.owner, c.repository)
                for c in payload.candidates
            ),
        ),
        row.action,
        row.connection_revision,
        row.authorization_revision,
    )
    return result


async def claim(
    op: WorkspaceOperation, product_id: UUID, token: SecretStr, pending_id: UUID
) -> PendingResult:
    """Consume in the caller's transaction; deletion rolls back with its work."""
    result = await inspect_pending(op, product_id, token, pending_id)
    row = await op.db.get(GitHubPendingConsent, pending_id)
    if row is None:
        raise ConsentChanged()
    await op.db.delete(row)
    return result


async def discard_expired(op: WorkspaceOperation) -> None:
    """Remove expired ciphertext in the caller's workspace."""
    await op.db.execute(
        delete(GitHubPendingConsent).where(
            GitHubPendingConsent.workspace_id == op.access.workspace_id,
            GitHubPendingConsent.expires_at <= datetime.now(UTC),
        )
    )


async def discard(
    op: WorkspaceOperation, product_id: UUID, token: SecretStr, pending_id: UUID
) -> None:
    """Dispose of a pending result even after its reviewed revisions change."""
    session = await current_session_binding(op, token.get_secret_value())
    row = await op.db.scalar(
        select(GitHubPendingConsent).where(GitHubPendingConsent.id == pending_id).with_for_update()
    )
    if row is None:
        return
    if (row.workspace_id, row.product_id, row.account_id, row.session_id) != (
        op.access.workspace_id,
        product_id,
        op.access.account_id,
        session,
    ):
        raise ConsentChanged()
    await op.db.delete(row)


@dataclass(frozen=True)
class PendingSummary:
    """Non-secret review data for the session that initiated consent."""

    id: UUID
    action: GitHubConsentAction
    expires_at: datetime
    state: Literal["ready", "stale"]
    connection_revision: UUID | None
    authorization_revision: UUID | None
    user_id: int | None = None
    login: str | None = None
    candidates: tuple[Candidate, ...] = ()


async def summaries(
    op: WorkspaceOperation, product_id: UUID, token: SecretStr
) -> list[PendingSummary]:
    """List only this session's pending confirmations, never credential material."""
    session = await current_session_binding(op, token.get_secret_value())
    await lock_product(op, product_id, read=True)
    rows = (
        await op.db.scalars(
            select(GitHubPendingConsent)
            .where(
                GitHubPendingConsent.workspace_id == op.access.workspace_id,
                GitHubPendingConsent.product_id == product_id,
                GitHubPendingConsent.account_id == op.access.account_id,
                GitHubPendingConsent.session_id == session,
            )
            .order_by(GitHubPendingConsent.expires_at.desc())
            .limit(20)
        )
    ).all()
    result: list[PendingSummary] = []
    for row in rows:
        try:
            await _validate(op, row, token)
        except ConsentChanged, PermissionDenied:
            result.append(
                PendingSummary(
                    row.id,
                    row.action,
                    row.expires_at,
                    "stale",
                    row.connection_revision,
                    row.authorization_revision,
                )
            )
            continue
        try:
            payload = _Payload.model_validate_json(
                unseal(configured_key(), row.key_id, _scope(row), row.ciphertext)
            )
        except ValidationError:
            raise ConsentChanged() from None
        result.append(
            PendingSummary(
                row.id,
                row.action,
                row.expires_at,
                "ready",
                row.connection_revision,
                row.authorization_revision,
                payload.user_id,
                payload.login,
                tuple(
                    Candidate(c.installation_id, c.repository_id, c.owner, c.repository)
                    for c in payload.candidates
                ),
            )
        )
    return result

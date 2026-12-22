"""Confirm one reviewed GitHub candidate without holding locks over HTTP."""

from dataclasses import dataclass, field
from uuid import UUID, uuid4

from app.modules.products.tree.github_callback import OpenOperation
from app.modules.products.tree.github_connections import (
    ConnectionReader,
    VerifiedRepository,
    VerifiedUserAuthorization,
    connect,
)
from app.modules.products.tree.github_consent import ConsentChanged
from app.modules.products.tree.github_credentials import VerifiedTokens, store_verified
from app.modules.products.tree.github_oauth import Candidate, Discovery, GitHubOAuth
from app.modules.products.tree.github_pending import PendingResult, claim, inspect_pending
from app.modules.products.tree.github_secrets import configured_app
from app.modules.workspaces.public import WorkspaceOperation
from pydantic import SecretStr, ValidationError


@dataclass(frozen=True)
class Choice:
    """Exact identity and candidate that the browser explicitly reviewed."""

    user_id: int
    login: str
    candidate: Candidate


@dataclass(frozen=True)
class Confirmation:
    """Scope and opaque pending identity for one confirmation request."""

    product_id: UUID
    pending_id: UUID
    session: SecretStr = field(repr=False)
    choice: Choice
    connection_revision: UUID | None
    authorization_revision: UUID | None


def _matches(discovery: Discovery, choice: Choice) -> bool:
    if (discovery.user_id, discovery.login) != (choice.user_id, choice.login):
        return False
    candidate = choice.candidate
    identities = [
        item
        for item in discovery.candidates
        if (item.installation_id, item.repository_id)
        == (candidate.installation_id, candidate.repository_id)
    ]
    return identities == [candidate]


async def _selected(
    op: WorkspaceOperation, product_id: UUID, result: PendingResult, choice: Choice
) -> UUID:
    connection = await ConnectionReader(op, product_id).current(op.access.workspace_id, product_id)
    if connection is None:
        raise ConsentChanged()
    candidate = choice.candidate
    if (
        connection.installation_id,
        connection.repository_id,
        connection.owner,
        connection.repository,
    ) != (
        candidate.installation_id,
        candidate.repository_id,
        candidate.owner,
        candidate.repository,
    ) or connection.revision != result.connection_revision:
        raise ConsentChanged()
    return connection.revision


async def _connect(
    op: WorkspaceOperation, product_id: UUID, result: PendingResult, choice: Choice
) -> UUID:
    app_id, _ = configured_app()
    candidate = choice.candidate
    try:
        verified = VerifiedRepository(
            workspace_id=op.access.workspace_id,
            product_id=product_id,
            expected_revision=result.connection_revision,
            app_id=app_id,
            installation_id=candidate.installation_id,
            repository_id=candidate.repository_id,
            owner=candidate.owner,
            repository=candidate.repository,
        )
    except ValidationError:
        raise ConsentChanged() from None
    await connect(op, product_id, verified)
    await op.db.flush()
    connection = await ConnectionReader(op, product_id).current(op.access.workspace_id, product_id)
    if connection is None:
        raise ConsentChanged()
    return connection.revision


async def _persist(op: WorkspaceOperation, request: Confirmation, result: PendingResult) -> None:
    if result.action == "select_repository":
        revision = await _connect(op, request.product_id, result, request.choice)
    else:
        revision = await _selected(op, request.product_id, result, request.choice)
    app_id, _ = configured_app()
    proof = VerifiedUserAuthorization(
        workspace_id=op.access.workspace_id,
        product_id=request.product_id,
        account_id=op.access.account_id,
        expected_revision=result.authorization_revision,
        app_id=app_id,
        installation_id=request.choice.candidate.installation_id,
        connection_revision=revision,
        github_user_id=request.choice.user_id,
        credential_ref=uuid4(),
    )
    tokens = result.tokens
    await store_verified(
        op,
        request.product_id,
        proof,
        VerifiedTokens(tokens.access, tokens.expires_at, tokens.refresh, tokens.refresh_expires_at),
    )


async def confirm(
    member: OpenOperation, owner: OpenOperation, oauth: GitHubOAuth, request: Confirmation
) -> None:
    """Revalidate the provider outside locks; claim and persist atomically once."""
    async with member() as op:
        observed = await inspect_pending(
            op, request.product_id, request.session, request.pending_id
        )
        if (observed.connection_revision, observed.authorization_revision) != (
            request.connection_revision,
            request.authorization_revision,
        ):
            raise ConsentChanged()
        if not _matches(observed.discovery, request.choice):
            raise ConsentChanged()
        if observed.action == "authorize_user":
            await _selected(op, request.product_id, observed, request.choice)
    app_id, _ = configured_app()
    current = await oauth.discover(observed.tokens.access, app_id)
    if not _matches(current, request.choice):
        raise ConsentChanged()
    open_final = owner if observed.action == "select_repository" else member
    async with open_final() as op:
        claimed = await claim(op, request.product_id, request.session, request.pending_id)
        if claimed != observed:
            raise ConsentChanged()
        await _persist(op, request, claimed)

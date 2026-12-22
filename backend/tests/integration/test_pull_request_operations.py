"""Exercise scoped pull request intents against PostgreSQL."""

import asyncio
import json
from unittest.mock import patch
from uuid import UUID, uuid4

import httpx
import pytest
from app.main import create_app
from app.modules.products.tree.branch_associations import get_branch_provider
from app.modules.products.tree.entities import PullRequestAssociation, PullRequestOperation
from app.modules.products.tree.github_read import GitHubReader, _Authorized
from app.modules.products.tree.github_write import GitHubWriter, Proposal
from app.modules.products.tree.pull_request_operations import get_writer
from app.modules.products.tree.pull_requests import Grant
from app.platform.config import settings
from app.platform.http.database import get_database
from pydantic import SecretStr
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError

from .browser import ORIGIN, Authenticator, _bootstrap, _clear_identity, _enroll, _sign_in
from .database import database, engine


class Provider:
    """Controlled grant and branch head without network access."""

    grant: Grant | None = None
    head: str | None = "a" * 40

    async def current_grant(
        self, account_id: UUID, workspace_id: UUID, product_id: UUID
    ) -> Grant | None:
        """Return the controlled grant."""
        return self.grant

    async def lookup_branch(self, grant: Grant, ref: str) -> str | None:
        """Return the controlled branch state."""
        if ref == "feature/work":
            return self.head
        if ref in {
            "main",
            "release/next",
            "develop",
            "stage",
            "task-base",
            "race",
            "revoked",
            "adapter",
        }:
            return "c" * 40
        return None


class Writer(Provider):
    """Offline provider with controllable result evidence."""

    def __init__(self) -> None:
        """Start with a successful exact response."""
        self.calls = 0
        self.move_on_create = False
        self.revoke_on_create = False
        self.revoke_on_evidence = False
        self.response: bytes | None = self.make_evidence("main", 12)
        self.choice: bytes | None = None

    @staticmethod
    def make_evidence(base: str, number: int) -> bytes:
        """Build a provider response for the selected target."""
        return json.dumps(
            {
                "id": 900 + number,
                "number": number,
                "head": {"ref": "feature/work", "sha": "a" * 40, "repo": {"id": 31}},
                "base": {"ref": base, "sha": "b" * 40, "repo": {"id": 31}},
            }
        ).encode()

    async def create(self, grant: Grant, proposal: Proposal) -> bytes | None:
        """Record a single simulated create attempt."""
        self.calls += 1
        if self.move_on_create:
            self.head = "d" * 40
        if self.revoke_on_create:
            self.grant = None
        return self.response

    async def evidence(self, grant: Grant, number: int) -> bytes | None:
        """Return selected controlled evidence."""
        if self.revoke_on_evidence:
            self.grant = None
        return self.choice


class AdapterReader(GitHubReader):
    """Use controlled scope and branches with the actual HTTP writer."""

    def __init__(self, provider: Writer) -> None:
        """Borrow the test provider's access state."""
        self.provider = provider

    async def _authorized(
        self, account: UUID, workspace: UUID, product: UUID
    ) -> _Authorized | None:
        grant = await self.provider.current_grant(account, workspace, product)
        if grant is None:
            return None
        return _Authorized(grant, SecretStr("synthetic-token"))

    async def _selected_repository(self, grant: Grant, credential: SecretStr) -> bool:
        return grant.repository_id == 31

    async def current_grant(
        self, account_id: UUID, workspace_id: UUID, product_id: UUID
    ) -> Grant | None:
        """Read the same current scoped test grant."""
        return await self.provider.current_grant(account_id, workspace_id, product_id)

    async def lookup_branch(self, grant: Grant, ref: str) -> str | None:
        """Read the controlled branch without external calls."""
        return await self.provider.lookup_branch(grant, ref)


class WritePermission:
    """Attest write access only for this isolated test."""

    async def allows(self, grant: Grant) -> bool:
        """Return the test permission."""
        return True


@pytest.mark.integration
def test_confirmation_claim_and_explicit_reconciliation() -> None:
    """Freeze authorized proposals and revalidate current provider evidence."""

    async def verify() -> None:
        await _clear_identity()
        provider = Writer()
        app = create_app()
        app.dependency_overrides[get_database] = lambda: database
        app.dependency_overrides[get_branch_provider] = lambda: provider
        app.dependency_overrides[get_writer] = lambda: provider
        transport = httpx.ASGITransport(app=app)
        async with (
            httpx.AsyncClient(
                transport=transport, base_url=ORIGIN, headers={"Origin": ORIGIN}
            ) as owner,
            httpx.AsyncClient(
                transport=transport, base_url=ORIGIN, headers={"Origin": ORIGIN}
            ) as anonymous,
            httpx.AsyncClient(
                transport=transport, base_url=ORIGIN, headers={"Origin": ORIGIN}
            ) as editor,
        ):
            _, account, workspace, _ = await _bootstrap(owner)
            root = f"/api/workspaces/{workspace}"
            product = (await owner.post(root + "/products", json={"name": "Product"})).json()["id"]
            tree = f"{root}/products/{product}/tree"
            epic = (
                await owner.post(tree, json={"kind": "epic", "name": "Epic", "release_id": None})
            ).json()["id"]
            feature = (
                await owner.post(
                    tree,
                    json={
                        "kind": "feature",
                        "name": "Feature",
                        "epic_id": epic,
                        "release_id": None,
                    },
                )
            ).json()["id"]

            async def make_pbi(name: str) -> str:
                response = await owner.post(
                    tree,
                    json={"kind": "pbi", "name": name, "feature_id": feature, "release_id": None},
                )
                assert response.status_code == 200
                return response.json()["id"]

            pbi = await make_pbi("First")
            branch = f"{tree}/pbis/{pbi}/branch"
            path = f"{tree}/pbis/{pbi}/pull-request/intents"
            provider.grant = Grant(account, UUID(workspace), UUID(product), "acme", "widget", 31)
            link = {"ref": "feature/work", "head": "a" * 40, "repository_id": 31}
            assert (await owner.put(branch, json=link)).status_code == 204
            proposal = {
                "id": str(uuid4()),
                "repository_id": 31,
                "head_ref": "feature/work",
                "head_sha": "a" * 40,
                "base_ref": "main",
                "title": "Change",
                "body": "Details",
                "kind": "implements",
                "authorize": True,
            }
            assert (await owner.post(path, json=proposal)).status_code == 200
            status_path = f"{path}/{proposal['id']}"
            assert (await anonymous.get(status_path)).status_code == 401
            empty_status = await owner.get(status_path)
            assert empty_status.status_code == 200
            assert empty_status.json()["operation"] is None
            assert empty_status.json()["creation_available"] is True
            app.dependency_overrides[get_writer] = lambda: None
            unavailable_status = await owner.get(status_path)
            assert unavailable_status.json()["creation_available"] is False
            app.dependency_overrides[get_writer] = lambda: provider
            endpoint = status_path + "/confirm"
            assert (await anonymous.post(endpoint, json={"confirm": True})).status_code == 401
            invite = await owner.post(root + "/invitations", json={"role": "editor"})
            key = Authenticator()
            await _enroll(editor, invite.json()["token"], "Editor", key)
            assert (await _sign_in(editor, key)).status_code == 204
            assert (await editor.post(endpoint, json={"confirm": True})).status_code == 403
            assert (await editor.get(status_path)).status_code == 403
            assert provider.calls == 0
            responses = await asyncio.gather(
                owner.post(endpoint, json={"confirm": True}),
                owner.post(endpoint, json={"confirm": True}),
            )
            assert all(response.status_code == 200 for response in responses)
            assert provider.calls == 1
            final = await owner.post(endpoint, json={"confirm": True})
            assert final.json()["state"] == "created"
            observed = await owner.get(status_path)
            assert observed.json()["operation"]["state"] == "created"
            assert provider.calls == 1
            assert (final.json()["provider_id"], final.json()["number"]) == (912, 12)
            async with database.sessions() as session:
                association = await session.scalar(
                    select(PullRequestAssociation).where(
                        PullRequestAssociation.product_id == UUID(product),
                        PullRequestAssociation.number == 12,
                    )
                )
                assert association is not None
                assert association.kind == "implements"
                assert association.pbi_id == UUID(pbi)
                with pytest.raises(IntegrityError):
                    async with session.begin_nested():
                        await session.execute(
                            update(PullRequestOperation)
                            .where(PullRequestOperation.intent_id == UUID(proposal["id"]))
                            .values(number=None)
                        )

            replacement = {**proposal, "id": str(uuid4())}
            assert (await owner.post(path, json=replacement)).status_code == 409
            evidence = json.loads(provider.make_evidence("main", 12))
            evidence["state"] = "open"
            provider.choice = json.dumps(evidence).encode()
            assert (await owner.post(path, json=replacement)).status_code == 409
            evidence["state"] = "closed"
            evidence["id"] = 9999
            provider.choice = json.dumps(evidence).encode()
            assert (await owner.post(path, json=replacement)).status_code == 409
            evidence["id"] = 912
            evidence["base"]["repo"]["id"] = 32
            provider.choice = json.dumps(evidence).encode()
            assert (await owner.post(path, json=replacement)).status_code == 409
            evidence["base"]["repo"]["id"] = 31
            evidence["head"]["sha"] = "d" * 40
            provider.choice = json.dumps(evidence).encode()
            saved_grant = provider.grant
            provider.revoke_on_evidence = True
            assert (await owner.post(path, json=replacement)).status_code == 409
            provider.revoke_on_evidence = False
            provider.grant = saved_grant
            rival = {**replacement, "id": str(uuid4())}
            results = await asyncio.gather(
                owner.post(path, json=replacement), owner.post(path, json=rival)
            )
            assert sorted(response.status_code for response in results) == [200, 409]
            assert provider.calls == 1
            assert (await owner.post(endpoint, json={"confirm": True})).json()["state"] == "created"
            assert provider.calls == 1

            uncertain = {**proposal, "id": str(uuid4()), "base_ref": "release/next"}
            assert (await owner.post(path, json=uncertain)).status_code == 200
            provider.response = None
            uncertain_path = f"{path}/{uncertain['id']}"
            response = await owner.post(uncertain_path + "/confirm", json={"confirm": True})
            assert response.json()["state"] == "unknown"
            assert (await owner.post(uncertain_path + "/confirm", json={"confirm": True})).json()[
                "state"
            ] == "unknown"
            assert provider.calls == 2
            assert (await owner.post(uncertain_path + "/cancel")).status_code == 409
            provider.choice = json.dumps(
                {**json.loads(provider.make_evidence("release/next", 13)), "state": "closed"}
            ).encode()
            assert (
                await owner.post(path, json={**uncertain, "id": str(uuid4())})
            ).status_code == 409
            provider.choice = provider.make_evidence("main", 13)
            assert (
                await owner.post(
                    uncertain_path + "/reconcile", json={"confirm": True, "number": 13}
                )
            ).status_code == 409
            provider.choice = provider.make_evidence("release/next", 13)
            selected = await owner.post(
                uncertain_path + "/reconcile", json={"confirm": True, "number": 13}
            )
            assert selected.json()["state"] == "reconciled"
            assert selected.json()["number"] == 13
            assert provider.calls == 2

            mismatch = {**proposal, "id": str(uuid4()), "base_ref": "develop"}
            assert (await owner.post(path, json=mismatch)).status_code == 200
            provider.response = provider.make_evidence("main", 14)
            mismatch_path = f"{path}/{mismatch['id']}"
            conflict = await owner.post(mismatch_path + "/confirm", json={"confirm": True})
            assert conflict.json()["state"] == "conflict"
            assert (conflict.json()["provider_id"], conflict.json()["number"]) == (914, 14)
            async with database.sessions() as session:
                assert (
                    await session.scalar(
                        select(PullRequestAssociation).where(
                            PullRequestAssociation.product_id == UUID(product),
                            PullRequestAssociation.number == 14,
                        )
                    )
                    is None
                )
            assert provider.calls == 3

            failure = {**proposal, "id": str(uuid4()), "base_ref": "stage"}
            assert (await owner.post(path, json=failure)).status_code == 200
            provider.response = provider.make_evidence("stage", 15)
            failure_path = f"{path}/{failure['id']}"
            with (
                patch(
                    "app.modules.products.tree.pull_request_operations._attach",
                    side_effect=RuntimeError("storage failure"),
                ),
                pytest.raises(RuntimeError, match="storage failure"),
            ):
                await owner.post(failure_path + "/confirm", json={"confirm": True})
            persisted = await owner.post(failure_path + "/confirm", json={"confirm": True})
            assert persisted.json()["state"] == "unknown"
            assert (persisted.json()["provider_id"], persisted.json()["number"]) == (915, 15)
            assert provider.calls == 4
            provider.choice = provider.make_evidence("stage", 15)
            recovered = await owner.post(
                failure_path + "/reconcile", json={"confirm": True, "number": 15}
            )
            assert recovered.json()["state"] == "reconciled"
            assert provider.calls == 4

            moved = {**proposal, "id": str(uuid4()), "base_ref": "another"}
            assert (await owner.post(path, json=moved)).status_code == 200
            provider.head = "b" * 40
            assert (
                await owner.post(f"{path}/{moved['id']}/confirm", json={"confirm": True})
            ).status_code == 409
            assert provider.calls == 4

            provider.head = "a" * 40
            racing = {**proposal, "id": str(uuid4()), "base_ref": "race"}
            assert (await owner.post(path, json=racing)).status_code == 200
            provider.response = provider.make_evidence("race", 17)
            provider.move_on_create = True
            raced = await owner.post(f"{path}/{racing['id']}/confirm", json={"confirm": True})
            assert raced.json()["state"] == "conflict"
            assert raced.json()["number"] == 17
            async with database.sessions() as session:
                assert (
                    await session.scalar(
                        select(PullRequestAssociation).where(
                            PullRequestAssociation.product_id == UUID(product),
                            PullRequestAssociation.number == 17,
                        )
                    )
                    is None
                )
            provider.move_on_create = False
            provider.head = "a" * 40

            revoked = {**proposal, "id": str(uuid4()), "base_ref": "revoked"}
            assert (await owner.post(path, json=revoked)).status_code == 200
            provider.response = provider.make_evidence("revoked", 18)
            provider.revoke_on_create = True
            assert (
                await owner.post(f"{path}/{revoked['id']}/confirm", json={"confirm": True})
            ).status_code == 404
            provider.revoke_on_create = False
            provider.grant = Grant(account, UUID(workspace), UUID(product), "acme", "widget", 31)
            retained = await owner.post(f"{path}/{revoked['id']}/confirm", json={"confirm": True})
            assert retained.json()["state"] == "unknown"
            assert retained.json()["number"] == 18

            task_response = await owner.put(
                f"{tree}/pbis/{pbi}/specification",
                json={
                    "kind": "task",
                    "revision": 0,
                    "id": None,
                    "name": "Task",
                    "change": "Change",
                    "limits": "",
                    "criterion_ids": [],
                },
            )
            task = task_response.json()["tasks"][0]["id"]
            assert (await owner.put(branch, json={**link, "task_id": task})).status_code == 204
            task_intent = {
                **proposal,
                "id": str(uuid4()),
                "task_id": task,
                "kind": "related",
                "base_ref": "task-base",
            }
            assert (await owner.post(path, json=task_intent)).status_code == 200
            provider.response = provider.make_evidence("task-base", 16)
            task_result = await owner.post(
                f"{path}/{task_intent['id']}/confirm", json={"confirm": True}
            )
            assert task_result.json()["state"] == "created"
            async with database.sessions() as session:
                task_link = await session.scalar(
                    select(PullRequestAssociation).where(
                        PullRequestAssociation.product_id == UUID(product),
                        PullRequestAssociation.number == 16,
                    )
                )
                assert task_link is not None
                assert task_link.task_id == UUID(task)
                assert task_link.kind == "related"

            adapter_intent = {**proposal, "id": str(uuid4()), "base_ref": "adapter"}
            assert (await owner.post(path, json=adapter_intent)).status_code == 200
            requests: list[httpx.Request] = []

            def github(request: httpx.Request) -> httpx.Response:
                requests.append(request)
                return httpx.Response(201, content=provider.make_evidence("adapter", 19))

            async with httpx.AsyncClient(transport=httpx.MockTransport(github)) as github_client:
                real_writer = GitHubWriter(
                    AdapterReader(provider), WritePermission(), github_client
                )
                app.dependency_overrides[get_writer] = lambda: real_writer
                result = await owner.post(
                    f"{path}/{adapter_intent['id']}/confirm", json={"confirm": True}
                )
            assert result.json()["state"] == "created"
            assert result.json()["number"] == 19
            assert len(requests) == 1
            assert requests[0].method == "POST"
            assert json.loads(requests[0].content)["base"] == "adapter"

    async def run() -> None:
        try:
            await verify()
        finally:
            await _clear_identity()
            await engine.dispose()

    with patch.object(settings, "auth_origin", ORIGIN):
        asyncio.run(run())

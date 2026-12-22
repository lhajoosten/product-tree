"""Link product work to an exact verified branch in the selected repository."""

from typing import Annotated, Protocol
from uuid import UUID

from app.modules.products.public import Develop, require_decision
from app.modules.products.tree.entities import BranchAssociation, Pbi, PbiSpecification, Task
from app.modules.products.tree.github_read import valid_branch_ref
from app.modules.products.tree.pull_requests import Grant, ProviderUnavailable
from app.modules.products.tree.repositories import TreeReader, TreeWriter
from app.modules.workspaces.public import WorkspaceResourceNotFound
from app.platform.exceptions import ConflictException, InvalidException
from fastapi import Depends
from pydantic import BaseModel, Field
from sqlalchemy import select


class InvalidBranch(InvalidException):
    """The supplied branch is not an exact valid short ref."""

    code = "invalid_branch_ref"
    message = "Enter a valid branch name."


class BranchChanged(ConflictException):
    """The reviewed branch or link changed."""

    code = "branch_changed"
    message = "The branch or link changed. Review it again."


class Provider(Protocol):
    """Read only through a currently authorized provider."""

    async def current_grant(
        self, account_id: UUID, workspace_id: UUID, product_id: UUID
    ) -> Grant | None:
        """Return a current selected-repository grant."""
        ...

    async def lookup_branch(self, grant: Grant, ref: str) -> str | None:
        """Read the exact ref under the grant."""
        ...


def get_branch_provider() -> Provider | None:
    """No production credential resolver or GitHub connection is configured."""
    return None


type BranchProvider = Annotated[Provider | None, Depends(get_branch_provider)]


class BranchChange(BaseModel, extra="forbid"):
    """A reviewed branch head and optional prior link head."""

    ref: str = Field(min_length=1, max_length=255)
    repository_id: int = Field(gt=0, lt=2**63)
    task_id: UUID | None = None
    head: str = Field(pattern=r"^[0-9a-fA-F]{40}$")
    previous_head: str | None = Field(default=None, pattern=r"^[0-9a-fA-F]{40}$")


class LinkedWork(BaseModel):
    """Visible work linked to this exact ref."""

    pbi_id: UUID
    pbi_name: str
    task_id: UUID | None
    task_name: str | None
    verified_head: str


class BranchView(BaseModel):
    """Current provider data and previously verified work links."""

    repository_id: int
    owner: str
    repository: str
    ref: str
    current_head: str | None
    work: list[LinkedWork]


async def _grant(
    tree: TreeReader, pbi: UUID, task: UUID | None, provider: Provider | None
) -> Grant:
    spec = await tree.find_specification(pbi)
    if task is not None and (spec is None or await tree.find_task(spec.id, task) is None):
        raise WorkspaceResourceNotFound()
    return await _provider_grant(tree, provider)


async def _provider_grant(tree: TreeReader, provider: Provider | None) -> Grant:
    if provider is None:
        raise ProviderUnavailable()
    access = tree.operation.access
    grant = await provider.current_grant(access.account_id, access.workspace_id, tree.product.id)
    if grant is None or (grant.account_id, grant.workspace_id, grant.product_id) != (
        access.account_id,
        access.workspace_id,
        tree.product.id,
    ):
        raise WorkspaceResourceNotFound()
    if grant.repository_id is None or not 0 < grant.repository_id < 2**63:
        raise ProviderUnavailable()
    return grant


async def view(
    tree: TreeReader, pbi: UUID, task: UUID | None, ref: str, provider: Provider | None
) -> BranchView:
    """Show verified current head and links for the selected repository."""
    if not valid_branch_ref(ref):
        raise InvalidBranch()
    grant = await _grant(tree, pbi, task, provider)
    assert provider is not None
    if grant.repository_id is None:
        raise ProviderUnavailable()
    head = await provider.lookup_branch(grant, ref)
    if (
        await provider.current_grant(grant.account_id, grant.workspace_id, grant.product_id)
        != grant
    ):
        raise WorkspaceResourceNotFound()
    # None means the ref could not be verified; it does not distinguish deletion from denial.
    common = (
        BranchAssociation.product_id == tree.product.id,
        BranchAssociation.repository_id == grant.repository_id,
        BranchAssociation.ref == ref,
    )
    db = tree.operation.db
    pbi_rows = (
        await db.execute(
            select(BranchAssociation, Pbi)
            .join(
                Pbi,
                (Pbi.product_id == BranchAssociation.product_id)
                & (Pbi.id == BranchAssociation.pbi_id),
            )
            .where(*common, Pbi.retirement_id.is_(None))
        )
    ).all()
    task_rows = (
        await db.execute(
            select(BranchAssociation, Pbi, Task)
            .join(
                Task,
                (Task.spec_id == BranchAssociation.spec_id)
                & (Task.id == BranchAssociation.task_id),
            )
            .join(PbiSpecification, PbiSpecification.id == Task.spec_id)
            .join(
                Pbi,
                (Pbi.product_id == PbiSpecification.product_id)
                & (Pbi.id == PbiSpecification.pbi_id),
            )
            .where(
                *common,
                Pbi.product_id == tree.product.id,
                Pbi.retirement_id.is_(None),
                Task.retirement_id.is_(None),
            )
        )
    ).all()
    work = [
        LinkedWork(
            pbi_id=item.id,
            pbi_name=item.name,
            task_id=None,
            task_name=None,
            verified_head=link.verified_head,
        )
        for link, item in pbi_rows
    ]
    work.extend(
        LinkedWork(
            pbi_id=item.id,
            pbi_name=item.name,
            task_id=task_row.id,
            task_name=task_row.name,
            verified_head=link.verified_head,
        )
        for link, item, task_row in task_rows
    )
    return BranchView(
        repository_id=grant.repository_id,
        owner=grant.owner,
        repository=grant.repository,
        ref=ref,
        current_head=head,
        work=work,
    )


class SavedBranch(BaseModel):
    """A saved snapshot, not a claim that the branch currently exists."""

    ref: str
    verified_head: str


async def saved(
    tree: TreeReader, pbi: UUID, task: UUID | None, provider: Provider | None
) -> list[SavedBranch]:
    """Find the current work item's stored links in the selected repository."""
    grant = await _grant(tree, pbi, task, provider)
    spec = await tree.find_specification(pbi)
    spec_id = spec.id if task is not None and spec is not None else None
    target = pbi if task is None else None
    rows = (
        await tree.operation.db.execute(
            select(BranchAssociation.ref, BranchAssociation.verified_head)
            .where(
                BranchAssociation.product_id == tree.product.id,
                BranchAssociation.repository_id == grant.repository_id,
                BranchAssociation.pbi_id == target,
                BranchAssociation.spec_id == spec_id,
                BranchAssociation.task_id == task,
            )
            .order_by(BranchAssociation.ref)
        )
    ).all()
    return [SavedBranch(ref=ref, verified_head=head) for ref, head in rows]


async def _change_grant(
    tree: TreeWriter, pbi: UUID, body: BranchChange, provider: Provider | None
) -> Grant:
    if not valid_branch_ref(body.ref):
        raise InvalidBranch()
    grant = await _grant(tree, pbi, body.task_id, provider)
    if grant.repository_id != body.repository_id:
        raise BranchChanged()
    return grant


async def _remove_link(tree: TreeWriter, current: BranchAssociation | None, head: str) -> None:
    if current is None:
        return
    if current.verified_head != head:
        raise BranchChanged()
    await tree.operation.db.delete(current)


async def change(
    tree: TreeWriter, pbi: UUID, body: BranchChange, provider: Provider | None, *, remove: bool
) -> None:
    """Change a single link after a fresh grant and head check."""
    await require_decision(tree.operation, tree.product.id, Develop(), human=True)
    grant = await _change_grant(tree, pbi, body, provider)
    assert provider is not None
    spec = await tree.find_specification(pbi)
    spec_id = spec.id if body.task_id is not None and spec is not None else None
    target = pbi if body.task_id is None else None
    db = tree.operation.db
    current = await db.scalar(
        select(BranchAssociation).where(
            BranchAssociation.product_id == tree.product.id,
            BranchAssociation.repository_id == grant.repository_id,
            BranchAssociation.ref == body.ref,
            BranchAssociation.pbi_id == target,
            BranchAssociation.spec_id == spec_id,
            BranchAssociation.task_id == body.task_id,
        )
    )
    if remove:
        await _remove_link(tree, current, body.head)
        return
    actual = await provider.lookup_branch(grant, body.ref)
    if actual is None:
        raise WorkspaceResourceNotFound()
    if actual != body.head:
        raise BranchChanged()
    if current is None:
        if body.previous_head is not None:
            raise BranchChanged()
        db.add(
            BranchAssociation(
                product_id=tree.product.id,
                pbi_id=target,
                spec_id=spec_id,
                task_id=body.task_id,
                repository_id=grant.repository_id,
                ref=body.ref,
                verified_head=actual,
            )
        )
        return
    if current.verified_head == actual:
        return
    if body.previous_head != current.verified_head:
        raise BranchChanged()
    current.verified_head = actual

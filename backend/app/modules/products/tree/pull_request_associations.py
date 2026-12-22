"""Persist and retrieve work links under a current external repository grant."""

from uuid import UUID

from app.modules.products.public import Develop, require_decision
from app.modules.products.tree.entities import (
    AssociationKind,
    Pbi,
    PbiSpecification,
    PullRequestAssociation,
    Task,
)
from app.modules.products.tree.pull_requests import Provider, ProviderUnavailable, resolve
from app.modules.products.tree.repositories import TreeReader, TreeWriter
from app.platform.exceptions import ConflictException
from pydantic import BaseModel, Field
from sqlalchemy import select


class AssociationChanged(ConflictException):
    """The relationship no longer matches the link the caller saw."""

    code = "pull_request_association_changed"
    message = "The relationship changed. Refresh linked work and try again."


class AssociationChange(BaseModel, extra="forbid"):
    """A single intended relationship to already existing work."""

    url: str = Field(max_length=512)
    task_id: UUID | None = None
    kind: AssociationKind


class AssociatedWork(BaseModel):
    """A visible work item associated with the requested PR."""

    pbi_id: UUID
    pbi_name: str
    task_id: UUID | None
    task_name: str | None
    kind: AssociationKind


class AssociationQuery(BaseModel):
    """Parameters used to resolve and filter linked work."""

    url: str = Field(max_length=512)
    task_id: UUID | None = None
    branch: str | None = Field(default=None, max_length=255)


class AssociationList(BaseModel):
    """The current provider branch and visible links in this product."""

    head_ref: str
    work: list[AssociatedWork]


async def _identity(
    tree: TreeReader, pbi: UUID, task: UUID | None, url: str, provider: Provider | None
) -> tuple[int, int, str]:
    resolved = await resolve(tree, pbi, task, url, provider)
    repo = resolved.grant.repository_id
    branch = resolved.pull_request.head_ref
    if repo is None or not 0 < repo < 2**63 or not 0 < resolved.number < 2**63:
        raise ProviderUnavailable()
    if branch is None or not branch or len(branch) > 255:
        raise ProviderUnavailable()
    return repo, resolved.number, branch


async def list_associations(
    tree: TreeReader,
    pbi: UUID,
    query: AssociationQuery,
    provider: Provider | None,
) -> AssociationList:
    """Only return active work in this product for the currently granted repository."""
    repo, number, head_ref = await _identity(tree, pbi, query.task_id, query.url, provider)
    if query.branch is not None and query.branch != head_ref:
        return AssociationList(head_ref=head_ref, work=[])
    db = tree.operation.db
    common = (
        PullRequestAssociation.product_id == tree.product.id,
        PullRequestAssociation.repository_id == repo,
        PullRequestAssociation.number == number,
    )
    pbi_rows = (
        await db.execute(
            select(PullRequestAssociation, Pbi)
            .join(
                Pbi,
                (Pbi.product_id == PullRequestAssociation.product_id)
                & (Pbi.id == PullRequestAssociation.pbi_id),
            )
            .where(*common, Pbi.retirement_id.is_(None))
        )
    ).all()
    task_rows = (
        await db.execute(
            select(PullRequestAssociation, Pbi, Task)
            .join(
                Task,
                (Task.spec_id == PullRequestAssociation.spec_id)
                & (Task.id == PullRequestAssociation.task_id),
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
        AssociatedWork(
            pbi_id=item.id, pbi_name=item.name, task_id=None, task_name=None, kind=link.kind
        )
        for link, item in pbi_rows
    ]
    work.extend(
        AssociatedWork(
            pbi_id=item.id,
            pbi_name=item.name,
            task_id=task_row.id,
            task_name=task_row.name,
            kind=link.kind,
        )
        for link, item, task_row in task_rows
    )
    return AssociationList(head_ref=head_ref, work=work)


async def change_association(
    tree: TreeWriter,
    pbi: UUID,
    change: AssociationChange,
    provider: Provider | None,
    *,
    remove: bool,
) -> None:
    """Require a developer decision and a fresh matching grant for every change."""
    await require_decision(tree.operation, tree.product.id, Develop(), human=True)
    repo, number, _ = await _identity(tree, pbi, change.task_id, change.url, provider)
    spec = await tree.find_specification(pbi)
    spec_id = spec.id if change.task_id is not None and spec is not None else None
    target_pbi = pbi if change.task_id is None else None
    db = tree.operation.db
    query = select(PullRequestAssociation).where(
        PullRequestAssociation.product_id == tree.product.id,
        PullRequestAssociation.repository_id == repo,
        PullRequestAssociation.number == number,
        PullRequestAssociation.pbi_id == target_pbi,
        PullRequestAssociation.spec_id == spec_id,
        PullRequestAssociation.task_id == change.task_id,
    )
    current = await db.scalar(query)
    if remove:
        if current is None:
            return
        if current.kind != change.kind:
            raise AssociationChanged()
        await db.delete(current)
        return
    if current is None:
        db.add(
            PullRequestAssociation(
                product_id=tree.product.id,
                pbi_id=target_pbi,
                spec_id=spec_id,
                task_id=change.task_id,
                repository_id=repo,
                number=number,
                kind=change.kind,
            )
        )
        return
    current.kind = change.kind

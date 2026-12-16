"""Apply product rules under the same lock as the actions they govern."""

from uuid import UUID

from app.modules.products.entities import PinnedPolicy
from app.modules.products.exceptions import PolicyChanged
from app.modules.products.policy import PolicyVersion, ProductPolicy
from app.modules.products.repositories import PolicyWriter


async def preview_policy(writer: PolicyWriter, proposed: PolicyVersion) -> list[UUID]:
    """Identify the exact set the Owner must confirm."""
    current = await writer.current()
    if current.revision != proposed.revision:
        raise PolicyChanged()
    return [pin.pbi_id for pin, _ in await _impact(writer, current, proposed)]


async def _impact(
    writer: PolicyWriter, current: PolicyVersion, proposed: PolicyVersion
) -> list[tuple[PinnedPolicy, ProductPolicy]]:
    """Overlay only changed fields. A previous new-work-only change stays pinned."""
    before = current.rules.model_dump()
    delta = {
        key: value for key, value in proposed.rules.model_dump().items() if before[key] != value
    }
    changes = []
    for pin in await writer.unfinished():
        updated = ProductPolicy.model_validate(pin.rules | delta)
        if updated.model_dump() != pin.rules:
            changes.append((pin, updated))
    return changes


async def change_policy(
    writer: PolicyWriter, proposed: PolicyVersion, reason: str | None, affected: list[UUID] | None
) -> PolicyVersion:
    """Reject stale previews and partial rollouts before writing anything."""
    current = await writer.current()
    if current.revision != proposed.revision:
        raise PolicyChanged()
    if affected is not None:
        changes = await _impact(writer, current, proposed)
        if sorted(affected) != [pin.pbi_id for pin, _ in changes]:
            raise PolicyChanged()
        for pin, rules in changes:
            pin.rules = rules.model_dump()
    if current.rules == proposed.rules:
        return current
    version = PolicyVersion(revision=current.revision + 1, rules=proposed.rules)
    writer.record(version, reason, affected)
    return version

"""Expose bounded text from a single caller-selected specification."""

from typing import Literal

from app.modules.agents.contracts import ModelFailure, ReadDraft
from langchain_core.tools import BaseTool, tool


def specification_tools(current: ReadDraft) -> list[BaseTool]:
    """Bind the reader here so resource IDs and credentials are never tool arguments."""

    @tool
    async def read_section(
        section: Literal["goal", "scope", "rules", "examples", "questions"],
    ) -> str:
        """Read a draft section. Use rules for business rules, restrictions and deadlines."""
        draft = await current()
        sections = {
            "goal": draft.goal,
            "scope": draft.scope,
            "rules": draft.rules,
            "examples": draft.examples,
            "questions": draft.questions,
        }
        return _bounded(sections[section])

    @tool
    async def read_criteria() -> str:
        """Read the PBI's acceptance criteria in display order."""
        draft = await current()
        return _bounded("\n".join(item.text for item in draft.criteria))

    return [read_section, read_criteria]


def _bounded(text: str) -> str:
    if len(text) > 4000:
        raise ModelFailure("The requested section exceeds the local agent's 4000 character limit.")
    return text or "(empty)"

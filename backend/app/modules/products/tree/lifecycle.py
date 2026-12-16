"""Execution vocabulary shared by the explorer and its history."""

from typing import Literal

type Stage = Literal[
    "draft",
    "ready",
    "todo",
    "in_progress",
    "in_review",
    "completed",
    "implemented",
    "ready_for_test",
    "approved_for_release",
    "done",
    "cancelled",
]
type Action = Literal[
    "ready",
    "start",
    "submit",
    "submit_non_code",
    "request_changes",
    "complete",
    "reopen",
    "cancel",
    "restore",
]

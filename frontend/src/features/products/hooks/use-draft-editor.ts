import { useState } from "react";
import { useSearch } from "@tanstack/react-router";
import type { Specification } from "@/api/generated/types.gen";

export type Mode = "task" | "specification";

export function useDraftEditor(
  latest: Specification,
  editable: boolean,
  canAddTask: boolean,
  taskId?: string,
) {
  // An earlier save can settle after this editor opens. Keep field values and
  // their concurrency precondition bound to the same reviewed snapshot.
  const [editing, setEditing] = useState<{ mode: Mode; draft: Specification }>();
  const { create } = useSearch({ from: "/workspaces/$workspaceId_/products/$productId" });
  const [shortcut, resetOverview] = useState(0);
  const [previous, setPrevious] = useState(create);
  // Navigation reaches this point only after any dirty editor has allowed it.
  if (previous !== create) {
    setPrevious(create);
    if (create === "task") {
      setEditing(undefined);
      resetOverview(shortcut + 1);
    }
  }
  const adding = !taskId && editing?.mode === "task";
  const active = (adding ? canAddTask : editable) ? editing : undefined;
  const draft = active?.draft ?? latest;

  return {
    active,
    draft,
    shortcut,
    edit: (mode: Mode) => setEditing({ mode, draft: latest }),
    finish: () => setEditing(undefined),
  };
}

import { useEffect } from "react";
import { useNavigate, useRouterState } from "@tanstack/react-router";

declare module "@tanstack/react-router" {
  interface HistoryState {
    activityNote?: string;
  }
}

function revealEntry(id: string) {
  const entry = document.getElementById("note-" + id);
  const closed = entry?.closest("details");
  if (closed) closed.open = true;
  entry?.focus();
}

export function useNoteNavigation(currentKey: string) {
  const navigate = useNavigate({ from: "/workspaces/$workspaceId/products/$productId" });
  const selected = useRouterState({ select: (state) => state.location.state.activityNote });
  useEffect(() => {
    if (selected) revealEntry(selected);
  }, [selected]);

  return (key: string, id: string) => {
    if (key === currentKey) revealEntry(id);
    else
      void navigate({ search: true, hash: key, state: { activityNote: id }, resetScroll: false });
  };
}

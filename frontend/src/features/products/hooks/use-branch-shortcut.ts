import { useEffect, useContext } from "react";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { Creation } from "../lib/creation";

// Preserve old creation bookmarks as the inline form moves into a dialog.
export function useBranchShortcut(kind: "feature" | "pbi", key: string, editable: boolean) {
  const { create } = useSearch({ from: "/workspaces/$workspaceId_/products/$productId" });
  const navigate = useNavigate({ from: "/workspaces/$workspaceId/products/$productId" });
  const { request, open } = useContext(Creation);
  useEffect(() => {
    if (!editable || request || create !== kind) return;
    open(kind, key);
    void navigate({
      hash: true,
      search: (previous) => ({ ...previous, create: undefined }),
      replace: true,
      resetScroll: false,
    });
  }, [editable, request, create, kind, key, open, navigate]);
}

import { useNavigate } from "@tanstack/react-router";
import type { WorkspaceSummary } from "@/api/generated/types.gen";
import type { ExplorerProps } from "../components/Explorer";
export function useExplorerCreate(workspace: WorkspaceSummary): ExplorerProps["onCreate"] {
  const navigate = useNavigate({ from: "/workspaces/$workspaceId/products/$productId" });
  if (workspace.role === "viewer") return undefined;
  return (kind, parentKey) =>
    void navigate({ search: { create: kind }, hash: parentKey || "releases" });
}

import { useEffect } from "react";
import { useNavigate, useSearch } from "@tanstack/react-router";
import type { TreeSnapshot } from "@/api/generated/types.gen";

export function useSprintSelection(tree: TreeSnapshot, done: () => void) {
  const { sprint } = useSearch({ from: "/workspaces/$workspaceId_/products/$productId" });
  const navigate = useNavigate({ from: "/workspaces/$workspaceId/products/$productId" });
  const plans = tree.sprints ?? [];
  const selected = sprint
    ? plans.find((p) => p.id === sprint)
    : (plans.find((p) => p.state === "active") ?? plans[0]);
  // Pin the default plan so another planner creating an earlier name cannot switch it.
  const selectedId = selected?.id;
  useEffect(() => {
    if (!sprint && selectedId)
      void navigate({
        search: (previous) => ({ ...previous, view: "sprint", sprint: selectedId }),
        hash: true,
        replace: true,
        resetScroll: false,
      });
  }, [navigate, sprint, selectedId]);
  async function choose(id: string) {
    await navigate({
      search: (previous) => ({ ...previous, view: "sprint", sprint: id }),
      hash: true,
      resetScroll: false,
    });
    done();
  }
  return { sprint, selected, plans, choose };
}

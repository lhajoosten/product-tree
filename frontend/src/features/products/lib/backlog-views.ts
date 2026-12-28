import type { Draft, TreeSnapshot } from "@/api/generated/types.gen";

export const views = ["Open", "All", "No sprint", "No release", "No estimate"] as const;
export const quickViews = ["Needs review", "Blocked"] as const;
export type View = (typeof views)[number] | (typeof quickViews)[number];
export type Selection = { text: string; view: View; progress: boolean };

// Owned by ProductTree for this visit only. Save criteria, never PBI IDs or branch scope.
export type Filters = Selection & {
  saved: { name: string; selection: Selection }[];
};
export const initialFilters: Filters = { text: "", view: "Open", progress: false, saved: [] };

export function filterBacklog(
  tree: TreeSnapshot,
  scoped: Draft[],
  filters: Pick<Filters, "text" | "view">,
  reference: (id: string) => string,
) {
  const query = filters.text.trim().toLowerCase();
  const features = new Map(tree.features.map((f) => [f.id, f.name]));
  const scheduled = new Set(tree.sprints?.flatMap((plan) => plan.pbi_ids));
  const blockedTasks = new Set(tree.blockers?.filter((b) => !b.resolved_at).map((b) => b.task_id));
  const blocked = new Set(tree.tasks?.filter((t) => blockedTasks.has(t.id)).map((t) => t.pbi_id));
  const all = scoped.filter((item) => {
    return (
      !query ||
      reference(item.id).toLowerCase().includes(query) ||
      item.name.toLowerCase().includes(query) ||
      features.get(item.feature_id)?.toLowerCase().includes(query)
    );
  });
  const open = all.filter((item) => item.stage !== "done" && item.stage !== "cancelled");
  const groups = {
    Open: open,
    All: all,
    "Needs review": open.filter((item) => item.stage === "in_review"),
    Blocked: open.filter((item) => blocked.has(item.id)),
    "No sprint": open.filter((item) => !scheduled.has(item.id)),
    "No release": open.filter((item) => !item.release_id),
    "No estimate": open.filter((item) => item.estimate_minutes == null),
  };
  return {
    items: groups[filters.view],
    counts: {
      Open: open.length,
      All: all.length,
      "Needs review": groups["Needs review"].length,
      Blocked: groups.Blocked.length,
      "No sprint": groups["No sprint"].length,
      "No release": groups["No release"].length,
      "No estimate": groups["No estimate"].length,
    },
  };
}

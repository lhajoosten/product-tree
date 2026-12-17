import type { Item, TreeSnapshot } from "@/api/generated/types.gen";

export type ExplorerGrouping = "product" | "release";
export type Level = "product" | "release" | "unscheduled" | "epic" | "feature" | "pbi" | "task";
export type Branch = Item & {
  kind: Level;
  key: string;
  release: string | null;
  children: Branch[];
  count: number;
};

function group<T>(items: T[], key: (item: T) => string) {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const id = key(item);
    const siblings = groups.get(id);
    if (siblings) siblings.push(item);
    else groups.set(id, [item]);
  }
  return groups;
}

export function hierarchy(product: Item, tree: TreeSnapshot, byProduct: boolean): Branch {
  const features = group(tree.features, (f) => f.epic_id);
  const tasks = group(tree.tasks ?? [], (t) => t.pbi_id);
  const drafts = group(tree.pbis, (p) =>
    byProduct ? p.feature_id : p.feature_id + "/" + p.release_id,
  );

  function branch(
    item: Item,
    kind: Level,
    key: string,
    release: string | null,
    children: Branch[],
  ): Branch {
    return {
      id: item.id,
      name: item.name,
      kind,
      key,
      release,
      children,
      count: kind === "pbi" ? 1 : children.reduce((sum, c) => sum + c.count, 0),
    };
  }

  function draft(item: TreeSnapshot["pbis"][number], prefix: string) {
    const children = (tasks.get(item.id) ?? []).map((t) =>
      branch(t, "task", prefix + "/task/" + t.id, item.release_id, []),
    );
    return branch(item, "pbi", prefix + "/pbi/" + item.id, item.release_id, children);
  }

  // Unscheduled keeps the whole structure available, even before the first draft.
  function epics(prefix: string, release: string | null) {
    const included = (item: { release_ids: string[] }) =>
      release === null || item.release_ids.includes(release);
    return tree.epics.filter(included).map((epic) => {
      const children = (features.get(epic.id) ?? []).filter(included).map((feature) => {
        const items = drafts.get(byProduct ? feature.id : feature.id + "/" + release) ?? [];
        return branch(
          feature,
          "feature",
          prefix + "/feature/" + feature.id,
          release,
          items.map((p) => draft(p, prefix)),
        );
      });
      return branch(epic, "epic", prefix + "/epic/" + epic.id, release, children);
    });
  }
  if (byProduct) return branch(product, "product", "product", null, epics("product", null));
  const releases = tree.releases.map((r) => branch(r, "release", r.id, r.id, epics(r.id, r.id)));
  releases.push(
    branch(
      { id: "unscheduled", name: "Unscheduled" },
      "unscheduled",
      "unscheduled",
      null,
      epics("unscheduled", null),
    ),
  );
  return branch(product, "product", "", null, releases);
}

export function trail(root: Branch, key: string): Branch[] {
  if (root.key === key) return [root];
  for (const child of root.children) {
    const path = trail(child, key);
    if (path.length) return [root, ...path];
  }
  return [];
}

function parentId(tree: TreeSnapshot, level: string, id: string) {
  if (level === "pbi") return id;
  if (level === "task") return tree.tasks?.find((task) => task.id === id)?.pbi_id;
  return undefined;
}

// A bookmark follows its PBI even after a move. Keep branch queries strict.
export function selectionKey(tree: TreeSnapshot, hash: string) {
  const [scope, level, id, ...rest] = hash.split("/");
  if (scope === "product" || rest.length) return hash;
  const pbiId = parentId(tree, level, id);
  if (!pbiId) return hash;
  const item = tree.pbis.find((p) => p.id === pbiId);
  return item ? (item.release_id ?? "unscheduled") + "/" + level + "/" + id : hash;
}

// The same feature can occur in several release paths. Each PBI has one global priority.
export function backlogItems(tree: TreeSnapshot, scope: Branch | undefined) {
  if (!scope) return [];
  const visible = new Set<string>();
  function collect(branch: Branch) {
    const id = parentId(tree, branch.kind, branch.id);
    if (id) visible.add(id);
    else branch.children.forEach(collect);
  }
  collect(scope);
  return tree.pbis.filter((item) => visible.has(item.id)).sort((a, b) => b.priority - a.priority);
}

export function itemScope(byProduct: boolean, releaseId: string | null | undefined) {
  return byProduct ? "product" : (releaseId ?? "unscheduled");
}

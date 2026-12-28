import type { Draft, TreeSnapshot } from "@/api/generated/types.gen";
import { assignSprint, reschedulePbi, transferSprint } from "@/api/tree";
import {
  describeIdentityFailure,
  shouldRefreshAfterFailure,
} from "@/features/identity/lib/feedback";
import { needsPlanningEstimate } from "../components/Estimate";

export type Destination = { kind: "sprint" | "release"; id: string; name: string };
export type Change = {
  item: Draft;
  source: string | null;
  from: string;
  atDestination: boolean;
  status: "ready" | "skipped" | "saved" | "failed";
  message: string;
};

export function destinations(tree: TreeSnapshot, kind: Destination["kind"]): Destination[] {
  const options =
    kind === "sprint"
      ? (tree.sprints ?? []).filter((s) => s.state !== "closed")
      : tree.releases.filter((r) => !r.accepted);
  return options.map(({ id, name }) => ({ id, name, kind }));
}

export function previewChanges(tree: TreeSnapshot, items: Draft[], target: Destination): Change[] {
  const sprint = target.kind === "sprint";
  const assignments = new Map<string, string>();
  const ambiguous = new Set<string>();
  for (const plan of tree.sprints ?? []) {
    for (const id of plan.pbi_ids) {
      if (assignments.has(id)) ambiguous.add(id);
      assignments.set(id, plan.id);
    }
  }
  const plans = new Map((tree.sprints ?? []).map((s) => [s.id, s]));
  const releases = new Map(tree.releases.map((r) => [r.id, r]));
  const available = destinations(tree, target.kind).some(
    (d) => d.id === target.id && d.name === target.name,
  );

  return items.map((item) => {
    const source = sprint ? (assignments.get(item.id) ?? null) : item.release_id;
    const plan = source && sprint ? plans.get(source) : undefined;
    const release = source && !sprint ? releases.get(source) : undefined;
    const from = plan?.name ?? release?.name ?? (sprint ? "No sprint" : "No release");
    const atDestination = available && !(sprint && ambiguous.has(item.id)) && source === target.id;
    let conflict = "";
    if (!available) conflict = "Destination changed or locked";
    else if (sprint && ambiguous.has(item.id)) conflict = "Conflicting sprint memberships";
    else if (atDestination) conflict = "Already assigned";
    else if (plan?.state === "closed") conflict = "Current sprint closed";
    else if (release?.accepted) conflict = "Current release accepted";
    else if (source && !plan && !release) conflict = "Unknown assignment";
    else if (sprint && needsPlanningEstimate(item)) conflict = "Estimate required";
    return {
      item,
      atDestination,
      source,
      from,
      status: conflict ? "skipped" : "ready",
      message: conflict || (source ? "Move" : "Add"),
    };
  });
}

// Use the server's atomic transfer and expected-source release commands. Never
// synthesize a transfer by removing a PBI and adding it in separate writes.
export function writeChange(workspace: string, product: string, row: Change, target: Destination) {
  const id = row.item.id;
  if (target.kind === "release") {
    return reschedulePbi(workspace, product, id, {
      expected_release_id: row.source,
      release_id: target.id,
    });
  }
  return row.source
    ? transferSprint(workspace, product, id, { source_id: row.source, destination_id: target.id })
    : assignSprint(workspace, product, id, { sprint_id: target.id, included: true });
}

function recheck(row: Change, latest: Change | undefined): Change | undefined {
  if (!latest) return { ...row, status: "skipped", message: "PBI no longer available" };
  if (latest.atDestination) {
    return { ...row, status: "saved", message: "Already at destination" };
  }
  const item = latest.item;
  if (item.estimate_minutes !== row.item.estimate_minutes) {
    return { ...row, status: "skipped", message: "Estimate changed to " + estimate(item) };
  }
  if (latest.status === "skipped") return { ...row, status: "skipped", message: latest.message };
  if (
    latest.source !== row.source ||
    item.release_id !== row.item.release_id ||
    item.feature_id !== row.item.feature_id ||
    item.name !== row.item.name ||
    item.stage !== row.item.stage ||
    latest.from !== row.from
  ) {
    return { ...row, status: "skipped", message: "Plan changed · now " + latest.from };
  }
  return undefined;
}

export function estimate(item: Draft) {
  return item.estimate_minutes == null ? "No estimate" : item.estimate_minutes + " min";
}

type Commands = {
  read: () => Promise<TreeSnapshot>;
  write: (row: Change) => Promise<void>;
  visible: (id: string) => boolean;
  report: (rows: Change[]) => void;
};

export async function applyChanges(
  rows: Change[],
  target: Destination,
  { read, write, visible, report }: Commands,
) {
  const result = [...rows];
  if (!rows.some((row) => row.status === "ready" || row.status === "failed")) return;
  async function refresh() {
    const tree = await read();
    return new Map(previewChanges(tree, tree.pbis, target).map((row) => [row.item.id, row]));
  }
  // Refresh once per batch and again before retry. A lost response can mask a
  // committed write, so re-check the failed row before attempting another one.
  let latest = await refresh();
  for (const [index, row] of rows.entries()) {
    if (row.status !== "ready" && row.status !== "failed") continue;
    const id = row.item.id;
    const skip = visible(id)
      ? recheck(row, latest.get(id))
      : { ...row, status: "skipped" as const, message: "Outside current view" };
    if (skip) result[index] = skip;
    else {
      try {
        await write(row);
        result[index] = { ...row, status: "saved", message: "Saved" };
      } catch (error) {
        const { message } = describeIdentityFailure(error, "Could not save this assignment.");
        result[index] = { ...row, status: "failed", message };
        report([...result]);
        try {
          if (!shouldRefreshAfterFailure(error)) throw error;
          latest = await refresh();
        } catch (failure) {
          // A retry is only for attempted writes. Require a new preview for
          // rows we could not attempt after losing access or connectivity.
          report(
            result.map((entry) =>
              entry.status === "ready"
                ? { ...entry, status: "skipped", message: "Not attempted · reopen planning" }
                : entry,
            ),
          );
          throw failure;
        }
        result[index] = recheck(row, latest.get(id)) ?? result[index];
      }
    }
    report([...result]);
  }
}

import type { TreeSnapshot, Item } from "@/api/generated/types.gen";
import { hierarchy, type Branch } from "./hierarchy";
import { stages } from "./execution";

type Change = {
  id: string;
  target: Branch;
  action: string;
  text?: string;
  actor: string;
  at: string;
};

export function recentActivity(tree: TreeSnapshot, product: Item, current: Branch) {
  const targets = new Map<string, Branch>();
  function collect(branch: Branch) {
    targets.set(branch.kind + "/" + branch.id, branch);
    branch.children.forEach(collect);
  }
  collect(current.kind === "product" ? hierarchy(product, tree, true) : current);
  const changes = [...noteActivity(tree, targets), ...workActivity(tree, targets)];
  return changes.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 5);
}

function noteAction(epic: string | null, resolved: boolean) {
  if (epic) return resolved ? "Resolved a question" : "Asked a question";
  return resolved ? "Resolved a decision" : "Recorded a decision";
}

function noteActivity(tree: TreeSnapshot, targets: Map<string, Branch>) {
  const changes: Change[] = [];
  for (const note of tree.notes ?? []) {
    const target = targets.get(
      note.epic_id ? "epic/" + note.epic_id : "feature/" + note.feature_id,
    );
    if (!target) continue;
    changes.push({
      target,
      id: note.id,
      text: note.text,
      action: noteAction(note.epic_id, false),
      actor: note.actor_id,
      at: note.created_at,
    });
    if (note.resolved_at && note.resolved_by)
      changes.push({
        target,
        id: note.id,
        text: note.text,
        action: noteAction(note.epic_id, true),
        actor: note.resolved_by,
        at: note.resolved_at,
      });
  }
  return changes;
}

function workActivity(tree: TreeSnapshot, targets: Map<string, Branch>) {
  const changes: Change[] = [];
  for (const event of tree.activity ?? []) {
    const parent = targets.get("pbi/" + event.pbi_id);
    if (!parent) continue;
    const target = event.task_id ? targets.get("task/" + event.task_id) : parent;
    if (target)
      changes.push({
        target,
        id: target.key,
        action: stages[event.result],
        actor: event.actor_id,
        at: event.occurred_at,
      });
  }
  return changes;
}

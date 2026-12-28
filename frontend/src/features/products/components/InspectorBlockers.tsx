import type { TreeSnapshot } from "@/api/generated/types.gen";

export function InspectorBlockers({ tree, pbiId }: { tree: TreeSnapshot; pbiId: string }) {
  const tasks = new Map(
    tree.tasks?.filter((task) => task.pbi_id === pbiId).map((task) => [task.id, task.name]),
  );
  const open = tree.blockers?.filter((entry) => !entry.resolved_at && tasks.has(entry.task_id));
  if (!open?.length) return null;
  return (
    <ul className="mt-2 space-y-1 text-sm text-warning" aria-label="Open task blockers">
      {open.map((entry) => (
        <li key={entry.id}>
          <strong>Blocked · {tasks.get(entry.task_id)}</strong>
          <p className="whitespace-pre-wrap">{entry.text}</p>
        </li>
      ))}
    </ul>
  );
}

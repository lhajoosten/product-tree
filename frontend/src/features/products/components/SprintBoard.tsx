import type { Draft, TreeSnapshot } from "../../../api/generated/types.gen";
import { stages } from "../lib/execution";
import { ExecutionPanel } from "./ExecutionPanel";

type Props = {
  items: Draft[];
  tree: TreeSnapshot;
  accountId: string;
  workspaceId: string;
  productId: string;
};

export function SprintBoard({ items, tree, accountId, workspaceId, productId }: Props) {
  const groups = new Map<string, NonNullable<TreeSnapshot["tasks"]>>();
  for (const task of tree.tasks ?? []) {
    const group = groups.get(task.pbi_id);
    if (group) group.push(task);
    else groups.set(task.pbi_id, [task]);
  }
  const count = items.reduce((sum, item) => sum + (groups.get(item.id)?.length ?? 1), 0);
  return (
    <section aria-label="Sprint work" className="mt-4">
      <p className="text-sm text-slate-600">
        {count} {count === 1 ? "work item" : "work items"}
      </p>
      <ul className="mt-3 grid gap-4 lg:grid-cols-2">
        {items.map((item) => {
          const tasks = groups.get(item.id);
          const path = { workspace_id: workspaceId, product_id: productId, pbi_id: item.id };
          return (
            <li key={item.id} className="min-w-0 rounded-xl border border-teal-900/15 bg-white p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-semibold wrap-anywhere">{item.name}</h3>
                <span className="rounded-md bg-teal-50 px-2 py-1 text-xs font-medium text-teal-900">
                  {stages[item.stage ?? "draft"]}
                </span>
              </div>
              {(!tasks || item.stage === undefined || item.stage === "draft") && (
                <ExecutionPanel accountId={accountId} path={path} tree={tree} />
              )}
              {tasks && (
                <ul>
                  {tasks.map((task) => (
                    <li className="mt-3 border-t border-slate-200 pt-3" key={task.id}>
                      <div className="flex justify-between gap-2 text-sm">
                        <span className="wrap-anywhere">{task.name}</span>
                        <span className="shrink-0">{stages[task.stage ?? "todo"]}</span>
                      </div>
                      <ExecutionPanel
                        accountId={accountId}
                        path={path}
                        tree={tree}
                        taskId={task.id}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

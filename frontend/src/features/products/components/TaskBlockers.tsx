import { useState } from "react";
import { Attribution, Composer } from "./Activity";
import type { Blocker, TreeSnapshot } from "@/api/generated/types.gen";
import { saveBlocker } from "@/api/tree";
import { skipped, useAppMutation } from "@/core/query/query";
import { ActionFeedback } from "@/features/identity/components/controls";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";
import { useComposerFocus } from "../hooks/use-composer-focus";
import { useTreeWrite } from "../hooks/use-tree-write";

type Props = {
  tree: TreeSnapshot;
  workspaceId: string;
  productId: string;
  pbi: string;
  task: string;
  editable: boolean;
  accountId: string;
};

function taskReports(tree: TreeSnapshot, task: string) {
  // Keep unresolved blockers above history even when an older report is still open.
  return (tree.blockers ?? [])
    .filter((entry) => entry.task_id === task)
    .sort((a, b) => Number(!!a.resolved_at) - Number(!!b.resolved_at));
}

function Report({
  entry,
  accountId,
  resolve,
}: {
  entry: Blocker;
  accountId: string;
  resolve?: () => void;
}) {
  return (
    <li className="py-2 wrap-anywhere">
      <p className="whitespace-pre-wrap">
        <strong className="data-[open=true]:text-warning" data-open={!entry.resolved_at}>
          {entry.resolved_at ? "Resolved" : "Blocked"}
        </strong>{" "}
        · {entry.text}
      </p>
      <Attribution actor={entry.actor_id} at={entry.created_at} accountId={accountId} />
      {entry.resolved_at && entry.resolved_by ? (
        <>
          <p className="mt-2 whitespace-pre-wrap">{entry.resolution}</p>
          <Attribution actor={entry.resolved_by} at={entry.resolved_at} accountId={accountId} />
        </>
      ) : (
        resolve && (
          <button className="min-h-10 font-semibold text-link hover:underline" onClick={resolve}>
            Resolve
          </button>
        )
      )}
    </li>
  );
}

function BlockerEditor({
  target,
  busy,
  save,
  close,
}: {
  target?: Blocker;
  busy: boolean;
  save: (value: string) => Promise<void>;
  close: () => void;
}) {
  return (
    <>
      <p className="text-muted wrap-anywhere">
        {target
          ? "Resolving · " + target.text
          : "Reporting a blocker leaves the task status unchanged."}
      </p>
      <Composer
        label={target ? "Resolution" : "Blocker"}
        busy={busy}
        submit={save}
        cancel={close}
      />
    </>
  );
}

export function TaskBlockers({
  tree,
  workspaceId,
  productId,
  pbi,
  task,
  editable,
  accountId,
}: Props) {
  const entries = taskReports(tree, task);
  const [target, setTarget] = useState<Blocker>();
  const path = { workspace_id: workspaceId, product_id: productId, pbi_id: pbi, task_id: task };
  const mutation = useAppMutation({
    ...useTreeWrite(accountId, workspaceId, productId),
    mutationFn: (text: string) => saveBlocker(path, text, target?.id),
    meta: { toast: { success: "Blocker saved." } },
  });
  const action = useIdentityAction();
  const busy = mutation.busy || action.busy;
  const { adding, trigger, close, setAdding } = useComposerFocus(busy);
  function begin(entry?: Blocker) {
    setTarget(entry);
    setAdding(true);
  }
  async function save(text: string) {
    await action.run(async () => {
      if ((await mutation.run(text)) !== skipped) close();
    }, "Could not save this blocker. Check the latest report before retrying.");
  }
  const canReport = editable && !adding;
  return (
    <section aria-label="Task blockers" className="mt-5 rounded-xl bg-inset px-4 py-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="section-title">Blockers</h2>
        {canReport && (
          <button
            ref={trigger}
            disabled={busy}
            className="min-h-10 font-semibold text-link hover:underline"
            onClick={() => begin()}
          >
            Report blocker
          </button>
        )}
      </div>
      {entries.length === 0 && !adding && <p className="text-muted">No blockers reported.</p>}
      <ul className="divide-y divide-divider">
        {entries.map((entry) => (
          <Report
            key={entry.id}
            entry={entry}
            accountId={accountId}
            resolve={canReport && !busy ? () => begin(entry) : undefined}
          />
        ))}
      </ul>
      {adding && editable && (
        <BlockerEditor target={target} busy={busy} save={save} close={close} />
      )}
      {action.feedback && <ActionFeedback feedback={action.feedback} />}
    </section>
  );
}

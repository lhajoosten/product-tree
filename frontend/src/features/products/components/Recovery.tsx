import { useLayoutEffect, useRef, useState } from "react";
import { Archive } from "@/core/icons";
import { DialogNotifications } from "@/core/components/Feedback";
import { actionButton } from "@/core/ui/controls";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";
import { ActionFeedback } from "@/features/identity/components/controls";
import { useRecovery, type RecoveryScope } from "../hooks/use-recovery";
import type { RecoveryEntry } from "@/api/generated/types.gen";

export function WorkspaceRecovery(scope: RecoveryScope) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    if (open) dialog.current?.showModal();
  }, [open]);
  return (
    <>
      <button
        title="Archive & trash"
        className={actionButton({
          tone: "secondary",
          class: "inline-flex items-center gap-2 max-[400px]:px-2.5",
        })}
        onClick={() => setOpen(true)}
      >
        <Archive size={16} aria-hidden="true" />
        <span className="max-[400px]:sr-only">Archive &amp; trash</span>
      </button>
      <dialog
        ref={dialog}
        onClose={() => setOpen(false)}
        aria-labelledby="workspace-recovery"
        className="fixed inset-0 m-auto max-h-[90dvh] w-[min(34rem,92vw)] space-y-4 overflow-auto rounded-xl border border-divider bg-raised p-5 text-sm wrap-anywhere text-foreground shadow-xl backdrop:bg-black/40"
      >
        <h2 id="workspace-recovery" className="text-xl font-semibold">
          Archive &amp; trash
        </h2>
        {open && <Recovery scope={scope} />}
        <button
          type="button"
          className={actionButton({ tone: "secondary" })}
          onClick={() => dialog.current?.close()}
        >
          Close
        </button>
        {open && <DialogNotifications />}
      </dialog>
    </>
  );
}
export function Recovery({ scope }: { scope: RecoveryScope }) {
  const { query, change } = useRecovery(scope);
  const action = useIdentityAction();
  const [selected, select] = useState<RecoveryEntry["state"]>();
  if (query.isError)
    return (
      <button className={actionButton()} onClick={() => void query.refetch()}>
        Retry loading archive
      </button>
    );
  if (query.isPending) return <output>Loading archive…</output>;
  const active = selected ?? query.data.at(0)?.state ?? "trashed";
  const rows = query.data.filter((row) => row.state === active);
  return (
    <>
      <div className="flex gap-1">
        {(["trashed", "archived"] as const).map((state) => (
          <button
            key={state}
            className={actionButton({ tone: state === active ? "primary" : "secondary" })}
            aria-pressed={state === active}
            onClick={() => select(state)}
          >
            {state === "trashed" ? "Trash" : "Archive"} ·{" "}
            {query.data.filter((row) => row.state === state).length}
          </button>
        ))}
      </div>
      {action.feedback && <ActionFeedback feedback={action.feedback} />}
      {!rows.length && <p>No {active} items.</p>}
      <ul className="divide-y divide-divider">
        {rows.map((row) => (
          <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <RecordLabel row={row} />
            {row.parent_hidden ? (
              <span className="text-muted">Restore parent first</span>
            ) : (
              <button
                className={actionButton({ tone: "secondary" })}
                aria-label={"Restore " + row.root.name}
                disabled={action.busy || change.busy}
                onClick={() =>
                  void action.run(async () => {
                    select(active);
                    await change.run(row);
                  }, "Unable to restore this item. Check its parent and current plan.")
                }
              >
                Restore
              </button>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}

function RecordLabel({ row }: { row: RecoveryEntry }) {
  return (
    <div className="min-w-0 flex-1 basis-48">
      <strong>{row.root.name}</strong>
      <p className="text-muted">
        {row.state === "archived" ? "Archived" : "Trashed"} {row.root.kind} · {row.count} nested{" "}
        {row.count === 1 ? "item" : "items"}
      </p>
      <p className="text-muted">
        {row.root.kind === "product" ? "Workspace" : row.path?.join(" / ")}
      </p>
      {row.note && <p className="mt-1">{row.note}</p>}
    </div>
  );
}

import { publicationLabel } from "./ReleaseAcceptance";
import { useLayoutEffect, useRef, useState } from "react";
import type { ReleasePlan, TreeSnapshot, WorkspaceSummary, Item } from "@/api/generated/types.gen";
import { reviseRelease } from "@/api/tree";
import { useAppMutation, skipped } from "@/core/query/query";
import { actionButton, controlInput } from "@/core/ui/controls";
import { ActionFeedback } from "@/features/identity/components/controls";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";
import { useTreeWrite } from "../hooks/use-tree-write";

type Props = {
  tree: TreeSnapshot;
  product: Item;
  workspace: WorkspaceSummary;
  accountId: string;
  id: string;
  detail?: boolean;
};

function target(date?: string | null) {
  if (!date) return "No target date";
  const now = new Date();
  const today = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
  ].join("-");
  return (date < today ? "Overdue · " : "Target · ") + date;
}

export function ReleasePromise(props: Props) {
  const { tree, id, detail, workspace } = props;
  const [editing, edit] = useState<ReleasePlan>();
  const plan = tree.releases.find((r) => r.id === id);
  if (!plan) return null;
  const count = tree.pbis.filter((p) => p.release_id === id).length;
  return (
    <div className="my-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          {detail && <h2 className="text-xl font-semibold wrap-anywhere">{plan.name}</h2>}
          <span className="text-sm text-muted">
            {plan.accepted ? "Accepted · " + publicationLabel(plan.publication) : "Planned"} ·{" "}
            {plan.accepted ? "Target · " + (plan.target_date ?? "None") : target(plan.target_date)}{" "}
            · {count ? count + " " + (count === 1 ? "PBI" : "PBIs") : "No PBIs planned"}
          </span>
        </div>
        {!plan.accepted && workspace.role !== "viewer" && (
          <button
            className="min-h-9 rounded-md px-2 text-sm text-link hover:bg-hover"
            aria-haspopup="dialog"
            onClick={() => edit(plan)}
          >
            Edit promise
          </button>
        )}
      </div>
      <p className="mt-1 max-w-prose whitespace-pre-wrap wrap-anywhere">
        {plan.promise ?? "No delivery promise yet."}
      </p>
      {editing && <PromiseEditor {...props} plan={editing} close={() => edit(undefined)} />}
    </div>
  );
}

function PromiseEditor({
  plan,
  accountId,
  workspace,
  product,
  close,
}: Props & { plan: ReleasePlan; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [promise, setPromise] = useState(plan.promise ?? "");
  const [date, setDate] = useState(plan.target_date ?? "");
  const action = useIdentityAction();
  const mutation = useAppMutation({
    ...useTreeWrite(accountId, workspace.id, product.id),
    mutationFn: () =>
      reviseRelease(
        { workspace_id: workspace.id, product_id: product.id, release_id: plan.id },
        { promise: promise.trim() || null, target_date: date || null, version: plan.version ?? 0 },
      ),
  });
  const busy = mutation.busy || action.busy;
  const changed = promise.trim() !== (plan.promise ?? "") || date !== (plan.target_date ?? "");
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  function save() {
    if (changed && !busy)
      void action.run(async () => {
        if ((await mutation.run(undefined)) !== skipped) close();
      }, "Could not save this release. Review the current plan before retrying.");
  }
  return (
    <dialog
      aria-label="Edit release promise"
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
      className="fixed inset-0 m-auto max-h-[90dvh] w-[min(32rem,92vw)] overflow-y-auto rounded-xl border border-divider bg-raised p-5 text-foreground shadow-xl backdrop:bg-black/50"
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <fieldset className="grid gap-4 text-sm" disabled={busy}>
          <legend className="mb-4 text-xl font-semibold wrap-anywhere">{plan.name}</legend>
          <label>
            Delivery promise
            <textarea
              className={controlInput()}
              rows={4}
              maxLength={10000}
              value={promise}
              onChange={(e) => setPromise(e.target.value)}
            />
          </label>
          <label>
            Target date
            <input
              type="date"
              className={controlInput()}
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </label>
          {action.feedback && <ActionFeedback feedback={action.feedback} />}
          <div className="flex flex-wrap justify-end gap-2">
            <button className={actionButton({ tone: "secondary" })} type="button" onClick={close}>
              Cancel
            </button>
            <button className={actionButton()} disabled={!changed}>
              Save promise
            </button>
          </div>
        </fieldset>
      </form>
    </dialog>
  );
}

import { useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Renaming, editableNames, type Named, type Target } from "../lib/renaming";
import { useRename } from "../hooks/use-rename";
import type { TreeSnapshot, WorkspaceSummary } from "@/api/generated/types.gen";
import { DialogNotifications } from "@/core/components/Feedback";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";
import { ActionFeedback } from "@/features/identity/components/controls";
import { useAppForm, useStore } from "@/core/form/use-app-form";
import { actionButton, controlInput } from "@/core/ui/controls";
import { Button } from "@/core/ui/Button";
import { Pencil } from "@/core/icons";
import { skipped } from "@/core/query/query";

type Scope = { accountId: string; workspace: WorkspaceSummary; productId: string };
export function RenameProvider({
  children,
  tree,
  ...scope
}: Scope & { tree: TreeSnapshot; children: ReactNode }) {
  const [target, setTarget] = useState<Target>();
  const enabled = scope.workspace.role !== "viewer";
  return (
    <Renaming value={enabled ? editableNames(tree, setTarget) : () => undefined}>
      {children}
      {enabled && target && (
        <RenameDialog {...scope} target={target} close={() => setTarget(undefined)} />
      )}
    </Renaming>
  );
}

export function ItemTitle({ item }: { item: Named }) {
  const rename = useContext(Renaming)(item);
  if (!rename) return item.name;
  return (
    <button
      type="button"
      className="group/title max-w-full rounded-md text-left wrap-anywhere hover:text-link"
      title={"Rename " + item.name}
      aria-haspopup="dialog"
      onClick={rename}
    >
      {item.name}
      <Pencil
        aria-hidden="true"
        size={15}
        className="ml-2 inline text-muted group-hover/title:text-link"
      />
    </button>
  );
}

export function RenameDialog({
  accountId,
  workspace,
  productId,
  target,
  close,
}: Scope & { target: Target; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const action = useIdentityAction();
  const rename = useRename(accountId, workspace.id, productId, target);
  const busy = rename.busy || action.busy;
  const label = "Rename " + (target.kind === "pbi" ? "PBI" : target.kind);
  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();
    input.current?.select();
    return () => node?.close();
  }, []);
  const form = useAppForm({
    defaultValues: { name: target.expected_name },
    onSubmit: ({ value }) =>
      action.run(async () => {
        if ((await rename.run(value.name.trim())) !== skipped) close();
      }, "Could not rename this item."),
  });
  const name = useStore(form.store, (state) => state.values.name);
  return (
    <dialog
      ref={dialog}
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
      className="fixed inset-0 m-auto w-[min(26rem,92vw)] rounded-xl border border-divider bg-raised p-5 text-foreground shadow-xl backdrop:bg-black/40"
    >
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy && name.trim() && name.trim() !== target.expected_name)
            void form.handleSubmit();
        }}
      >
        <h2 className="text-xl font-semibold">{label}</h2>
        <label className="block text-sm font-medium">
          Name
          <input
            ref={input}
            className={controlInput()}
            required
            maxLength={120}
            disabled={busy}
            value={name}
            onChange={(event) => form.setFieldValue("name", event.target.value)}
          />
        </label>
        {!name.trim() && (
          <p role="alert" className="text-sm text-warning">
            Enter a name.
          </p>
        )}
        {action.feedback && <ActionFeedback feedback={action.feedback} />}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            className={actionButton({ tone: "secondary" })}
            disabled={busy}
            onClick={close}
          >
            Cancel
          </button>
          <Button
            loading={action.busy}
            className={actionButton()}
            disabled={busy || !name.trim() || name.trim() === target.expected_name}
          >
            Save name
          </Button>
        </div>
      </form>
      <DialogNotifications />
    </dialog>
  );
}

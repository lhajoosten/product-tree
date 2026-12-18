import { useLayoutEffect, useRef, useState } from "react";
import type {
  Item,
  TreeSnapshot,
  WorkspaceSummary,
  ProductObjective,
} from "@/api/generated/types.gen";
import { Pencil, Plus } from "@/core/icons";
import { editObjective } from "@/api/tree";
import { useAppForm, useStore } from "@/core/form/use-app-form";
import { skipped, useAppMutation } from "@/core/query/query";
import { actionButton, controlInput } from "@/core/ui/controls";
import { Button } from "@/core/ui/Button";
import { ActionFeedback } from "@/features/identity/components/controls";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";
import { useTreeWrite } from "../hooks/use-tree-write";
import { useEditorFocus } from "../hooks/use-editor-focus";
import { Artwork } from "./CardBackground";

type Context = { accountId: string; workspace: WorkspaceSummary; product: Item };
const label = "Edit objective and purpose";

export function Objective({ tree, ...props }: Context & { tree: TreeSnapshot }) {
  const [draft, setDraft] = useState<ProductObjective>();
  const editable = props.workspace.role !== "viewer";
  const empty = !tree.objective && !tree.purpose;
  const trigger = useRef<HTMLButtonElement>(null);
  function open() {
    setDraft({ objective: tree.objective ?? null, purpose: tree.purpose ?? null });
  }
  const restoreFocus = useRef(false);
  function close() {
    restoreFocus.current = true;
    setDraft(undefined);
  }
  useLayoutEffect(() => {
    if (!draft && restoreFocus.current) {
      restoreFocus.current = false;
      trigger.current?.focus({ preventScroll: true });
    }
  }, [draft]);
  return (
    <>
      <section
        aria-label="Current objective"
        className="relative isolate my-5 flex min-h-32 flex-col justify-center overflow-hidden rounded-xl bg-[#164d43] px-5 py-5 text-white sm:px-7"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 right-0 -z-10 aspect-[5/2] h-full max-h-80 -translate-y-1/2 mask-l-from-15% opacity-25 md:opacity-40"
        >
          <Artwork background={tree.background} />
        </div>
        <div
          data-empty={empty}
          className="flex items-center justify-between gap-3 data-[empty=true]:flex-col data-[empty=true]:items-start data-[empty=true]:gap-2"
        >
          <h2 className="text-xs font-semibold tracking-widest text-[#c2f2e7] uppercase">
            Current objective
          </h2>
          {editable && (
            <button
              ref={trigger}
              type="button"
              aria-label={empty ? undefined : label}
              title={label}
              aria-haspopup="dialog"
              data-empty={empty}
              className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg focus-visible:outline-white data-[empty=true]:min-h-10 data-[empty=true]:text-lg data-[empty=true]:font-semibold data-[empty=true]:hover:underline data-[empty=false]:size-9 data-[empty=false]:bg-black/30 data-[empty=false]:hover:bg-black/50"
              onClick={open}
            >
              {empty ? (
                <>
                  <Plus size={18} aria-hidden="true" />
                  Set an objective
                </>
              ) : (
                <Pencil size={16} aria-hidden="true" />
              )}
            </button>
          )}
        </div>
        {(!empty || !editable) && (
          <p className="mt-1 max-w-prose text-xl font-bold whitespace-pre-wrap wrap-anywhere">
            {tree.objective || "No objective set"}
          </p>
        )}
        {tree.purpose && (
          <p className="mt-2 max-w-prose text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere">
            {tree.purpose}
          </p>
        )}
      </section>
      {editable && draft && (
        <ObjectiveDialog
          accountId={props.accountId}
          product={props.product}
          workspace={props.workspace}
          expected={draft}
          close={close}
        />
      )}
    </>
  );
}

function ObjectiveDialog({
  accountId,
  product,
  workspace,
  expected,
  close,
}: Context & { expected: ProductObjective; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  const action = useIdentityAction();
  const mutation = useAppMutation({
    ...useTreeWrite(accountId, workspace.id, product.id),
    mutationFn: (value: ProductObjective) =>
      editObjective(workspace.id, product.id, { expected, value }),
    meta: { toast: { success: "Objective and purpose saved." } },
  });
  const busy = mutation.busy || action.busy;
  const form = useAppForm({
    defaultValues: { objective: expected.objective ?? "", purpose: expected.purpose ?? "" },
    onSubmit: ({ value }) =>
      action.run(async () => {
        if (
          (await mutation.run({
            objective: value.objective.trim() || null,
            purpose: value.purpose.trim() || null,
          })) !== skipped
        )
          close();
      }, "Could not save your objective and purpose."),
  });
  const fields = useStore(form.store, (state) => state.values);
  const dirty =
    fields.objective.trim() !== (expected.objective ?? "") ||
    fields.purpose.trim() !== (expected.purpose ?? "");
  const ref = useEditorFocus(dirty, undefined, busy, "nearest");
  return (
    <dialog
      ref={dialog}
      aria-label={label}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) close();
      }}
      className="fixed inset-0 m-auto max-h-[90dvh] w-[min(32rem,92vw)] overflow-y-auto rounded-xl border border-divider bg-raised p-5 text-foreground shadow-xl backdrop:bg-black/50"
    >
      <form
        ref={ref}
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy && dirty) void form.handleSubmit();
        }}
      >
        <h2 className="text-xl font-semibold">{label}</h2>
        <label className="block text-sm font-medium">
          Current objective
          <textarea
            rows={2}
            className={controlInput({ className: "mt-2 font-normal" })}
            placeholder="What are we working towards right now?"
            maxLength={10000}
            disabled={busy}
            value={fields.objective}
            onChange={(event) => form.setFieldValue("objective", event.target.value)}
          />
        </label>
        <label className="block text-sm font-medium">
          Product purpose
          <textarea
            rows={3}
            className={controlInput({ className: "mt-2 font-normal" })}
            placeholder="Who is this product for and what does it help them do?"
            maxLength={10000}
            disabled={busy}
            value={fields.purpose}
            onChange={(event) => form.setFieldValue("purpose", event.target.value)}
          />
        </label>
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
          <Button type="submit" className={actionButton()} loading={busy} disabled={!dirty}>
            Save
          </Button>
        </div>
      </form>
    </dialog>
  );
}

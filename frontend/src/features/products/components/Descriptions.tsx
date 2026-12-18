import { useLayoutEffect, useRef, useState } from "react";
import { Artwork } from "./CardBackground";
import { Pencil } from "@/core/icons";
import { useAppForm, useStore } from "@/core/form/use-app-form";
import { skipped, useAppMutation } from "@/core/query/query";
import { actionButton, controlInput } from "@/core/ui/controls";
import { Button } from "@/core/ui/Button";
import { ActionFeedback } from "@/features/identity/components/controls";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";
import { useEditorFocus } from "../hooks/use-editor-focus";
import { useTreeWrite } from "../hooks/use-tree-write";
import { describeItem, type DescriptionEdit } from "@/api/tree";
import type { Item, TreeSnapshot, WorkspaceSummary } from "@/api/generated/types.gen";
import type { Branch } from "../lib/hierarchy";

type Context = { accountId: string; workspace: WorkspaceSummary; product: Item };
type Entry = { label: string; edit: DescriptionEdit };

function entries({ id, kind }: Branch, tree: TreeSnapshot): Entry[] {
  if (kind === "product") {
    return (
      [
        ["objective", "Current objective"],
        ["purpose", "Product purpose"],
      ] as const
    ).map(([field, label]) => ({
      label,
      edit: { kind, id, field, expected: tree[field] ?? null, value: null },
    }));
  }
  if (kind === "epic") {
    const epic = tree.epics.find((item) => item.id === id);
    return (
      [
        ["problem", "Problem"],
        ["outcome", "Desired outcome"],
        ["measure", "Success measure"],
      ] as const
    ).map(([field, label]) => ({
      label,
      edit: { kind, id, field, expected: epic?.[field] ?? null, value: null },
    }));
  }
  if (kind === "feature") {
    const feature = tree.features.find((item) => item.id === id);
    return (
      [
        ["capability", "Capability"],
        ["scope", "In scope"],
        ["exclusions", "Out of scope"],
        ["rules", "Business rules"],
        ["examples", "Example"],
      ] as const
    ).map(([field, label]) => ({
      label,
      edit: { kind, id, field, expected: feature?.[field] ?? null, value: null },
    }));
  }
  return [];
}

export function Descriptions({
  tree,
  current,
  accountId,
  workspace,
  product,
}: Context & { current: Branch; tree: TreeSnapshot }) {
  const fields = entries(current, tree);
  if (!fields.length) return null;
  const content = fields.map((entry) => (
    <Description
      key={entry.edit.field}
      accountId={accountId}
      product={product}
      workspace={workspace}
      {...entry}
    />
  ));
  if (current.kind !== "product")
    return (
      <div className="my-5 space-y-3 text-base [&_div.font-semibold]:justify-between [&_div.font-semibold>span]:text-base">
        {content}
      </div>
    );
  return (
    <div className="relative isolate my-5 overflow-hidden rounded-xl bg-[#164d43] px-5 py-3 text-sm text-white sm:px-7 [&_button[title]]:text-white [&_button[title]]:hover:bg-white/15 [&_form]:rounded-lg [&_form]:bg-surface [&_form]:p-3 [&_form]:text-foreground [&_.text-muted]:text-white">
      <div
        aria-hidden="true"
        className="absolute inset-y-0 right-0 -z-10 w-2/3 mask-l-from-15% opacity-35 [&_img]:object-cover"
      >
        <Artwork background={tree.background} />
      </div>
      {content}
    </div>
  );
}

function Description({ edit, label, ...context }: Entry & Context) {
  const [draft, setDraft] = useState<DescriptionEdit>();
  const trigger = useRef<HTMLButtonElement>(null);
  const restore = useRef(false);
  useLayoutEffect(() => {
    if (!draft && restore.current) {
      restore.current = false;
      trigger.current?.focus({ preventScroll: true });
    }
  }, [draft]);
  function finish() {
    restore.current = true;
    setDraft(undefined);
  }
  const editable = context.workspace.role !== "viewer";
  if (draft && editable) return <Editor {...context} label={label} edit={draft} finish={finish} />;
  const action = (edit.expected ? "Edit " : "Add ") + label;
  return (
    <div
      data-field={edit.field}
      className="py-1 data-[field=objective]:[&>p]:text-xl data-[field=objective]:[&>p]:font-bold"
    >
      <div className="flex items-center gap-2 font-semibold">
        <span className="text-sm">{label}</span>
        {editable && (
          <button
            type="button"
            ref={trigger}
            title={action}
            aria-label={action}
            className="inline-flex min-h-8 min-w-8 items-center justify-center rounded-md px-2 text-link hover:bg-hover"
            onClick={() => setDraft(edit)}
          >
            {edit.expected ? <Pencil size={15} aria-hidden="true" /> : "+ Add"}
          </button>
        )}
      </div>
      {edit.expected && (
        <p className="whitespace-pre-wrap leading-relaxed wrap-anywhere">{edit.expected}</p>
      )}
      {!edit.expected && !editable && <p className="text-muted">Not set</p>}
    </div>
  );
}

function Editor({
  accountId,
  workspace,
  product,
  label,
  edit,
  finish,
}: Context & Entry & { finish: () => void }) {
  const mutation = useAppMutation({
    ...useTreeWrite(accountId, workspace.id, product.id),
    mutationFn: (value: string | null) =>
      describeItem(workspace.id, product.id, { ...edit, value }),
    meta: { toast: { success: "Description updated." } },
  });
  const action = useIdentityAction();
  const busy = mutation.busy || action.busy;
  const initial = edit.expected ?? "";
  const form = useAppForm({
    defaultValues: { text: initial },
    onSubmit: ({ value }) =>
      action.run(async () => {
        if ((await mutation.run(value.text.trim() || null)) !== skipped) finish();
      }, "Could not save this description."),
  });
  const text = useStore(form.store, (state) => state.values.text);
  const editor = useEditorFocus(text !== initial, undefined, busy, "nearest");
  return (
    <form
      ref={editor}
      className="scroll-mt-20 space-y-3 py-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy) void form.handleSubmit();
      }}
    >
      <label className="block font-semibold">
        {label}
        <textarea
          className={controlInput({ className: "mt-2 min-h-24 font-normal" })}
          maxLength={10000}
          disabled={busy}
          value={text}
          onKeyDown={(event) => {
            if (event.key === "Escape" && !busy) {
              event.preventDefault();
              event.stopPropagation();
              finish();
            }
          }}
          onChange={(event) => form.setFieldValue("text", event.target.value)}
        />
      </label>
      {action.feedback && <ActionFeedback feedback={action.feedback} />}
      <div className="flex gap-2">
        <Button
          type="submit"
          className={actionButton()}
          loading={busy}
          disabled={initial === text.trim()}
        >
          Save
        </Button>
        <button
          type="button"
          className={actionButton({ tone: "secondary" })}
          disabled={busy}
          onClick={finish}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

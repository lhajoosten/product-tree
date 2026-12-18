import { ClosePlan } from "./SprintClosure";
import { useLayoutEffect, useRef, useState } from "react";
import type {
  TreeSnapshot,
  SprintPlan,
  WorkspaceSummary,
  UpdateSprintData,
} from "@/api/generated/types.gen";
import { reviseSprint } from "@/api/tree";
import { useAppForm, useStore } from "@/core/form/use-app-form";
import { useAppMutation, skipped } from "@/core/query/query";
import { actionButton, controlInput } from "@/core/ui/controls";
import { ActionFeedback } from "@/features/identity/components/controls";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";
import { useTreeWrite } from "../hooks/use-tree-write";
import { useEditorFocus } from "../hooks/use-editor-focus";

type Props = {
  plan: SprintPlan;
  workspace: WorkspaceSummary;
  productId: string;
  accountId: string;
  active?: SprintPlan;
  tree: TreeSnapshot;
};
type Command = UpdateSprintData["body"];
function schedule(plan: SprintPlan) {
  if (plan.start_date && plan.end_date) return plan.start_date + " – " + plan.end_date;
  if (plan.start_date) return "From " + plan.start_date;
  if (plan.end_date) return "Until " + plan.end_date;
  return "No dates";
}
export function SprintDetails(props: Props) {
  const { plan, workspace } = props;
  return (
    <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
      <div className="min-w-0 flex-auto">
        {plan.goal && <p className="max-w-prose whitespace-pre-wrap wrap-anywhere">{plan.goal}</p>}
        <p className="text-sm text-muted">
          <strong>{plan.state === "active" ? "Active" : "Planned"}</strong> · {schedule(plan)} ·{" "}
          {plan.capacity_minutes ? plan.capacity_minutes + " min capacity" : "No capacity set"}
        </p>
      </div>
      {workspace.role !== "viewer" && <SprintActions {...props} />}
    </div>
  );
}
function SprintActions({ tree, plan, accountId, workspace, productId, active }: Props) {
  const [preview, setPreview] = useState<{ tree: TreeSnapshot; plan: SprintPlan }>();
  const [editing, edit] = useState<SprintPlan>();
  const action = useIdentityAction();
  const mutation = useAppMutation({
    ...useTreeWrite(accountId, workspace.id, productId),
    mutationFn: (body: Command) =>
      reviseSprint({ workspace_id: workspace.id, product_id: productId, sprint_id: plan.id }, body),
  });
  const busy = mutation.busy || action.busy;
  function save(body: Command) {
    if (!busy)
      void action.run(async () => {
        if ((await mutation.run(body)) !== skipped) edit(undefined);
      }, "Could not update this sprint. Check the latest plan before retrying.");
  }
  function start() {
    if (window.confirm("Start " + plan.name + " as the active sprint for this product?"))
      save({ kind: "start", version: plan.version ?? 0 });
  }
  const feedback = action.feedback && <ActionFeedback feedback={action.feedback} />;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <button
        className="min-h-10 rounded-lg px-2 text-sm text-link hover:bg-hover"
        disabled={busy}
        onClick={() => edit(plan)}
        aria-haspopup="dialog"
      >
        Edit plan
      </button>
      {plan.state === "active" && (
        <button
          disabled={busy}
          className={actionButton({ tone: "secondary" })}
          aria-haspopup="dialog"
          onClick={() => setPreview({ tree, plan })}
        >
          Close sprint
        </button>
      )}
      {!active && (
        <button className={actionButton({ tone: "secondary" })} disabled={busy} onClick={start}>
          Start sprint
        </button>
      )}
      {active && active.id !== plan.id && (
        <span className="text-sm wrap-anywhere text-muted">{active.name} is active</span>
      )}
      {preview ? (
        <ClosePlan
          tree={preview.tree}
          plan={preview.plan}
          save={save}
          close={() => setPreview(undefined)}
          busy={busy}
        >
          {feedback}
        </ClosePlan>
      ) : editing ? (
        <EditPlan plan={editing} close={() => edit(undefined)} busy={busy} save={save}>
          {feedback}
        </EditPlan>
      ) : (
        feedback
      )}
    </div>
  );
}
function EditPlan({
  plan,
  busy,
  close,
  save,
  children,
}: {
  plan: SprintPlan;
  busy: boolean;
  close: () => void;
  save: (body: Command) => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  const form = useAppForm({
    defaultValues: {
      goal: plan.goal ?? "",
      start: plan.start_date ?? "",
      end: plan.end_date ?? "",
      capacity: plan.capacity_minutes?.toString() ?? "",
    },
    onSubmit: ({ value }) =>
      save({
        kind: "edit",
        version: plan.version ?? 0,
        goal: value.goal.trim() || null,
        start_date: value.start || null,
        end_date: value.end || null,
        capacity_minutes: value.capacity ? Number(value.capacity) : null,
      }),
  });
  const value = useStore(form.store, (state) => state.values);
  const dirty = useStore(form.store, (state) => state.isDirty);
  const focus = useEditorFocus(dirty, undefined, busy, "nearest");
  const invalid = value.start && value.end && value.start > value.end;
  return (
    <dialog
      ref={ref}
      aria-label="Edit sprint plan"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) close();
      }}
      className="fixed inset-0 m-auto max-h-[90dvh] w-[min(32rem,92vw)] overflow-y-auto rounded-xl border border-divider bg-raised p-5 text-foreground shadow-xl backdrop:bg-black/50"
    >
      <form
        ref={focus}
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy && !invalid) void form.handleSubmit();
        }}
      >
        <fieldset disabled={busy} className="min-w-0 space-y-4 text-sm">
          <legend className="mb-4 text-xl font-semibold wrap-anywhere">{plan.name}</legend>
          <label className="block">
            Sprint goal
            <textarea
              className={controlInput()}
              maxLength={1000}
              rows={3}
              value={value.goal}
              onChange={(event) => form.setFieldValue("goal", event.target.value)}
            />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label>
              Start date
              <input
                type="date"
                className={controlInput()}
                value={value.start}
                onChange={(event) => form.setFieldValue("start", event.target.value)}
              />
            </label>
            <label>
              End date
              <input
                type="date"
                className={controlInput()}
                value={value.end}
                onChange={(event) => form.setFieldValue("end", event.target.value)}
              />
            </label>
          </div>
          {invalid && <p role="alert">End date must be on or after start date.</p>}
          <label className="block">
            Capacity (minutes)
            <input
              type="number"
              min={1}
              max={2147483647}
              step={1}
              className={controlInput()}
              value={value.capacity}
              onChange={(event) => form.setFieldValue("capacity", event.target.value)}
            />
          </label>
          <p className="text-muted">All fields are optional. Capacity is a planning guide.</p>
          {children}
          <div className="flex justify-end gap-2">
            <button type="button" className={actionButton({ tone: "secondary" })} onClick={close}>
              Cancel
            </button>
            <button type="submit" className={actionButton()} disabled={!dirty || Boolean(invalid)}>
              Save plan
            </button>
          </div>
        </fieldset>
      </form>
    </dialog>
  );
}

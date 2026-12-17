import { actionButton, controlInput } from "@/core/ui/controls";
import { useAppForm, useStore } from "@/core/form/use-app-form";
import { Button } from "@/core/ui/Button";
import { useEstimate } from "@/features/products/hooks/use-estimate";
import type { Draft, WorkspaceSummary } from "@/api/generated/types.gen";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";
import { ActionFeedback } from "@/features/identity/components/controls";

export function needsPlanningEstimate(item: Draft) {
  return item.estimate_rule === "before_planning" && !item.estimate_minutes;
}
export function estimateLabel(item: Draft) {
  switch (item.estimate_rule) {
    case "before_execution":
      return "Estimate required before execution";
    case "before_planning":
      return "Estimate required before sprint planning";
    default:
      return "Estimate optional";
  }
}

export function Estimate({
  accountId,
  workspace,
  productId,
  item,
}: {
  accountId: string;
  workspace: WorkspaceSummary;
  productId: string;
  item: Draft;
}) {
  const action = useIdentityAction();
  const mutation = useEstimate(accountId, workspace.id, productId, item);
  const current = String(item.estimate_minutes ?? "");
  function save(minutes: string) {
    return action.run(async () => {
      await mutation.run(minutes ? Number(minutes) : null);
    }, "Could not save this estimate.");
  }
  return (
    <section className="my-4 space-y-2 text-sm">
      <p>
        {estimateLabel(item)} · {current ? current + " min" : "No estimate"}
      </p>
      {workspace.role !== "viewer" && (
        <EstimateForm
          key={current}
          current={current}
          busy={action.busy || mutation.busy}
          loading={action.busy}
          save={save}
        />
      )}
      {action.feedback && <ActionFeedback feedback={action.feedback} />}
    </section>
  );
}

function EstimateForm({
  current,
  busy,
  loading,
  save,
}: {
  current: string;
  busy: boolean;
  loading: boolean;
  save: (minutes: string) => Promise<void>;
}) {
  const form = useAppForm({
    defaultValues: { minutes: current },
    onSubmit: ({ value }) => save(value.minutes),
  });
  const minutes = useStore(form.store, (state) => state.values.minutes);
  return (
    <form
      className="flex flex-wrap items-end gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <label className="font-medium">
        Estimate (minutes)
        <input
          className={controlInput()}
          disabled={busy}
          type="number"
          placeholder="Unestimated"
          min={1}
          max={2147483647}
          value={minutes}
          onChange={(event) => form.setFieldValue("minutes", event.target.value)}
        />
      </label>
      <Button
        loading={loading}
        className={actionButton({ tone: "secondary" })}
        disabled={busy || minutes === current}
      >
        Save estimate
      </Button>
    </form>
  );
}

import { useId, useRef, useState, useLayoutEffect, type KeyboardEvent } from "react";
import { skipped } from "@/core/query/query";
import { Pencil } from "@/core/icons";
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

type Props = {
  accountId: string;
  workspace: WorkspaceSummary;
  productId: string;
  item: Draft;
  compact?: boolean;
};
function valueLabel(value: string) {
  return value ? value + " min" : "No estimate";
}

export function Estimate(props: Props) {
  const { item, workspace, compact } = props;
  const [initial, setInitial] = useState<string>();
  const description = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const restore = useRef(false);
  const current = String(item.estimate_minutes ?? "");
  const label = estimateLabel(item);
  const editable = workspace.role !== "viewer";
  useLayoutEffect(() => {
    if (initial === undefined && restore.current) {
      restore.current = false;
      trigger.current?.focus({ preventScroll: true });
    }
  }, [initial]);
  function close() {
    restore.current = true;
    setInitial(undefined);
  }
  if (!editable)
    return (
      <span className="text-sm">
        {label} · {valueLabel(current)}
      </span>
    );
  return (
    <div
      data-compact={compact}
      className="group/estimate min-w-0 text-sm not-data-[compact=true]:my-4"
    >
      {initial === undefined ? (
        <button
          type="button"
          ref={trigger}
          aria-label="Edit estimate"
          aria-describedby={description}
          title={label}
          onClick={() => setInitial(current)}
          className="inline-flex min-h-8 max-w-full items-center gap-2 rounded-md text-left font-semibold text-link hover:underline"
        >
          <span id={description}>
            {!compact && label + " · "}
            {valueLabel(current)}
          </span>
          <Pencil size={14} aria-hidden="true" className="shrink-0" />
        </button>
      ) : (
        <EstimateEditor {...props} initial={initial} current={current} close={close} />
      )}
    </div>
  );
}

function EstimateEditor({
  accountId,
  workspace,
  productId,
  item,
  current,
  initial,
  close,
}: Props & { current: string; initial: string; close: () => void }) {
  const action = useIdentityAction();
  const mutation = useEstimate(accountId, workspace.id, productId, item);
  const busy = mutation.busy || action.busy;
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  const form = useAppForm({
    defaultValues: { minutes: initial },
    onSubmit: ({ value }) =>
      action.run(async () => {
        const saved = await mutation.run(value.minutes ? Number(value.minutes) : null);
        if (saved !== skipped) close();
      }, "Could not save this estimate."),
  });
  const minutes = useStore(form.store, (state) => state.values.minutes);
  const stale = current !== initial;
  function cancelOnEscape(event: KeyboardEvent) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    if (!busy) close();
  }
  return (
    <form
      className="space-y-2 text-sm"
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy) void form.handleSubmit();
      }}
    >
      <label className="block font-medium">
        <span className="mb-1 block group-data-[compact=true]/estimate:sr-only">
          Estimate (minutes)
        </span>
        <input
          ref={input}
          onKeyDown={cancelOnEscape}
          className={controlInput()}
          type="number"
          placeholder="Unestimated"
          min={1}
          max={2147483647}
          disabled={busy}
          value={minutes}
          onChange={(event) => form.setFieldValue("minutes", event.target.value)}
        />
      </label>
      <p className="text-xs text-muted">
        <span className="hidden group-data-[compact=true]/estimate:inline">Minutes · </span>
        {estimateLabel(item)}
      </p>
      {stale && <output>Current estimate · {valueLabel(current)}</output>}
      {action.feedback && <ActionFeedback feedback={action.feedback} />}
      <div className="flex flex-wrap gap-2">
        <Button
          loading={action.busy}
          onKeyDown={cancelOnEscape}
          className={actionButton({ tone: "secondary" })}
          disabled={busy || minutes === current}
        >
          {stale ? "Replace current estimate" : "Save estimate"}
        </Button>
        <button
          type="button"
          className="rounded-md px-2 py-1 hover:bg-hover"
          disabled={busy}
          onClick={close}
          onKeyDown={cancelOnEscape}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

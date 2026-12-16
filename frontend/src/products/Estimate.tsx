import { Button } from "../components/Button";
import { useRouter } from "@tanstack/react-router";
import { useState } from "react";
import type { Draft, WorkspaceSummary } from "../api/generated/types.gen";
import { estimatePbi } from "../api/tree";
import { useIdentityAction } from "../identity/action";
import { ActionFeedback, inputClass, secondaryClass } from "../identity/controls";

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
  workspace,
  productId,
  item,
}: {
  workspace: WorkspaceSummary;
  productId: string;
  item: Draft;
}) {
  const action = useIdentityAction();
  const router = useRouter();
  const current = String(item.estimate_minutes ?? "");
  const [minutes, setMinutes] = useState(current);
  return (
    <section className="my-4 space-y-2 text-sm">
      <p>
        {estimateLabel(item)} · {current ? current + " min" : "No estimate"}
      </p>
      {workspace.role !== "viewer" && (
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void action.run(
              async () => {
                await estimatePbi(workspace.id, productId, item, minutes ? Number(minutes) : null);
                await router.invalidate({ sync: true });
              },
              "Could not save this estimate.",
              { success: "Estimate saved." },
            );
          }}
        >
          <label className="font-medium">
            Estimate (minutes)
            <input
              className={inputClass}
              disabled={action.busy}
              type="number"
              placeholder="Unestimated"
              min={1}
              max={2147483647}
              value={minutes}
              onChange={(event) => setMinutes(event.target.value)}
            />
          </label>
          <Button loading={action.busy} className={secondaryClass} disabled={minutes === current}>
            Save estimate
          </Button>
        </form>
      )}
      {action.feedback && <ActionFeedback feedback={action.feedback} />}
    </section>
  );
}

import type { Draft, SprintPlan } from "@/api/generated/types.gen";
import { Button } from "@/core/ui/Button";
import { actionButton } from "@/core/ui/controls";
import type { SprintChange } from "../hooks/use-sprint-membership";
import { needsPlanningEstimate } from "./Estimate";

type Props = {
  showSource?: boolean;
  item: Draft;
  source: SprintPlan;
  destination?: SprintPlan;
  busy: boolean;
  change: (request: SprintChange) => void;
};

export function SprintMove({ item, source, destination, busy, change, showSource }: Props) {
  const label = destination
    ? "Move " + item.name + " from " + source.name + " to " + destination.name
    : "Move to sprint";
  return (
    <Button
      className={actionButton({ tone: "secondary" })}
      aria-label={label}
      disabled={busy || !destination || needsPlanningEstimate(item)}
      onClick={() => {
        if (destination && window.confirm(label + "?"))
          change({ id: item.id, source: source.id, sprint: destination.id });
      }}
    >
      {showSource ? "Move from " + source.name : "Move"}
    </Button>
  );
}

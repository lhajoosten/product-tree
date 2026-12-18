import { ItemTitle } from "./Rename";
import { NameActions } from "./ItemActions";
import { laneFor } from "../lib/sprint-lanes";
import type { Item, Draft, Stage } from "@/api/generated/types.gen";
import { distribution } from "../lib/progress";
import { stageMarker } from "./ProgressBreakdown";

const order: Stage[] = [
  "done",
  "completed",
  "approved_for_release",
  "ready_for_test",
  "implemented",
  "in_review",
  "in_progress",
  "ready",
  "todo",
  "draft",
  "cancelled",
];

export function SprintProgress({
  planned,
  plan,
  outside,
  children,
}: {
  children: React.ReactNode;
  planned: Draft[];
  plan: Item;
  outside: number;
}) {
  return (
    <section aria-label="Sprint progress" className="mt-5">
      <div className="flex items-center gap-2">
        <h2 className="min-w-0 text-xl font-semibold">
          <ItemTitle item={{ ...plan, kind: "sprint" }} />
        </h2>
        <NameActions item={{ ...plan, kind: "sprint" }} />
      </div>
      {children}
      <ProgressSummary planned={planned} />
      {outside > 0 && (
        <p className="mt-1 text-sm text-muted">
          {outside} sprint {outside === 1 ? "PBI" : "PBIs"} outside this selection.
        </p>
      )}
    </section>
  );
}

export function ProgressSummary({ planned }: { planned: Draft[] }) {
  const minutes = planned.reduce((sum, item) => sum + (item.estimate_minutes ?? 0), 0);
  const { stages, estimated, count } = distribution(planned, "items");
  const underway = (stages.get("in_progress") ?? 0) + (stages.get("in_review") ?? 0);
  const implemented = Array.from(stages).reduce(
    (sum, [stage, total]) => (laneFor[stage] === "implemented" ? sum + total : sum),
    0,
  );
  return (
    <>
      <div aria-hidden="true" className="my-3 flex h-2 overflow-hidden rounded-full bg-inset">
        {order
          .filter((stage) => stages.has(stage))
          .map((stage) => (
            <span
              key={stage}
              className={stageMarker({ stage })}
              style={{ flexGrow: stages.get(stage) }}
            />
          ))}
      </div>
      <div className="flex flex-wrap justify-between gap-2 text-sm text-muted" aria-live="polite">
        <span>
          {stages.get("done") ?? 0} of {count} done · {underway} underway
          {implemented > 0 && ` · ${implemented} implemented`}
        </span>
        <span>
          <span className="sr-only">In selection · </span>
          {minutes} min estimated · {count - estimated} missing
        </span>
      </div>
    </>
  );
}

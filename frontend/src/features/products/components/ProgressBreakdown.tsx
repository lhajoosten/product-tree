import { tv } from "tailwind-variants";
import type { Draft, Stage } from "../../../api/generated/types.gen";
import { Button } from "../../../core/ui/Button";
import { stages } from "../lib/execution";
import { distribution, type Measure } from "../lib/progress";

const marker = tv({
  variants: {
    stage: {
      draft: "bg-slate-400",
      ready: "bg-sky-600",
      todo: "bg-slate-500",
      in_progress: "bg-blue-700",
      in_review: "bg-violet-600",
      completed: "bg-cyan-600",
      implemented: "bg-teal-700",
      ready_for_test: "bg-amber-600",
      approved_for_release: "bg-lime-700",
      done: "bg-green-800",
      cancelled: "bg-stone-600",
    } satisfies Record<Stage, string>,
    dot: { true: "size-2.5 rounded-full" },
  },
});
const order: Stage[] = [
  "draft",
  "ready",
  "todo",
  "in_progress",
  "in_review",
  "completed",
  "implemented",
  "ready_for_test",
  "approved_for_release",
  "done",
  "cancelled",
];

export type MeasureChoice = { measure: Measure; setMeasure: (value: Measure) => void };

export function ProgressBreakdown({
  items,
  measure,
  setMeasure,
}: { items: Draft[] } & MeasureChoice) {
  const result = distribution(items, measure);
  const unit = measure === "items" ? "PBIs" : "min";
  const visible = order.filter((stage) => result.stages.has(stage));
  return (
    <section
      aria-label="Lifecycle distribution"
      className="my-4 rounded-xl border border-teal-900/15 bg-white p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-semibold">Lifecycle distribution</h2>
        <fieldset aria-label="Progress measure" className="flex gap-1 rounded-lg bg-slate-100 p-1">
          {(["items", "minutes"] as const).map((value) => (
            <Button
              key={value}
              aria-pressed={measure === value}
              onClick={() => setMeasure(value)}
              className="rounded-md px-3 py-1 text-sm font-medium aria-pressed:bg-white aria-pressed:text-teal-900 aria-pressed:shadow-sm"
            >
              {value === "items" ? "Item count" : "Estimated effort"}
            </Button>
          ))}
        </fieldset>
      </div>
      <div aria-live="polite">
        {result.total > 0 ? (
          <>
            <div
              aria-hidden="true"
              className="my-3 flex h-3 overflow-hidden rounded-full bg-slate-100"
            >
              {visible.map((stage) => (
                <span
                  key={stage}
                  className={marker({ stage })}
                  style={{ flexGrow: result.stages.get(stage) }}
                />
              ))}
            </div>
            <ul className="flex flex-wrap gap-x-5 gap-y-2 text-sm tabular-nums">
              {visible.map((stage) => (
                <li key={stage} className="flex items-center gap-2">
                  <span aria-hidden="true" className={marker({ stage, dot: true })} />
                  {stages[stage]} · {result.stages.get(stage)} / {result.total} {unit}
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="mt-3 text-sm">
            {result.count ? "No estimated effort available." : "No PBIs in scope."}
          </p>
        )}
        <p className="mt-2 text-xs text-slate-600">
          {result.estimated} of {result.count} PBIs estimated · {result.count - result.estimated}{" "}
          missing. Weights use current PBI estimates. Time spent and task counts do not affect them.
        </p>
      </div>
    </section>
  );
}

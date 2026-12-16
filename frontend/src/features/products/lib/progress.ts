import type { Draft, Stage } from "../../../api/generated/types.gen";

export type Measure = "items" | "minutes";

type ScopedItem = Pick<Draft, "id" | "stage" | "estimate_minutes">;

export function distribution(items: ScopedItem[], measure: Measure) {
  const unique = new Map(items.map((item) => [item.id, item]));
  const stages = new Map<Stage, number>();
  let total = 0;
  let estimated = 0;
  for (const item of unique.values()) {
    const stage = item.stage ?? "draft";
    const minutes = item.estimate_minutes;
    if (minutes != null) estimated++;
    const value = measure === "items" ? 1 : (minutes ?? 0);
    stages.set(stage, (stages.get(stage) ?? 0) + value);
    total += value;
  }
  return { stages, total, estimated, count: unique.size };
}

import { expect, test } from "vitest";
import { distribution } from "./progress";

test("combines item counts across unequal branches without averaging or duplicating a PBI", () => {
  const first = { id: "single", stage: "done", estimate_minutes: 30 } as const;
  const other = Array.from({ length: 9 }, (_, i) => ({
    id: String(i),
    stage: i === 0 ? ("done" as const) : ("in_progress" as const),
    estimate_minutes: i === 0 ? 90 : 15,
  }));
  const items = [first, ...other, first];
  const count = distribution(items, "items");
  expect(count.total).toBe(10);
  expect(count.stages.get("done")).toBe(2);
  const weighted = distribution(items, "minutes");
  expect(weighted.stages.get("done")).toBe(120);
  expect(weighted.total).toBe(240);
  expect(weighted.estimated).toBe(10);
});

test("incomplete estimates affect only weighting and reopening preserves the denominator", () => {
  const items = [
    { id: "x", stage: "implemented" as const, estimate_minutes: 40 },
    { id: "y", stage: "in_review" as const },
  ];
  const weighted = distribution(items, "minutes");
  expect(weighted).toMatchObject({ total: 40, estimated: 1, count: 2 });
  expect(weighted.stages.get("in_review")).toBe(0);
  expect(
    distribution([{ ...items[0], stage: "in_progress" }, items[1]], "items").stages.get(
      "in_progress",
    ),
  ).toBe(1);
  expect(distribution([], "items").total).toBe(0);
  expect(distribution([items[1]], "minutes").total).toBe(0);
});

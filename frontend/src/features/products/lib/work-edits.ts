import type { Draft } from "@/api/generated/types.gen";

// Adding work does not edit the existing links of completed siblings.
export function canAddTask(item: Draft) {
  return ["draft", "ready", "in_progress"].includes(item.stage ?? "draft");
}

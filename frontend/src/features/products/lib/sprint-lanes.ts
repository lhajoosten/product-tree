import type { Stage } from "@/api/generated/types.gen";

export const lanes = [
  "todo",
  "in_progress",
  "in_review",
  "implemented",
  "done",
  "cancelled",
] as const;
type Lane = (typeof lanes)[number];
export const laneFor: Record<Stage, Lane> = {
  draft: "todo",
  ready: "todo",
  todo: "todo",
  in_progress: "in_progress",
  in_review: "in_review",
  implemented: "implemented",
  ready_for_test: "implemented",
  approved_for_release: "implemented",
  done: "done",
  completed: "done",
  cancelled: "cancelled",
};

import { tv } from "tailwind-variants";
import type { Stage } from "@/api/generated/types.gen";
import { Circle, CircleCheck, CircleDashed, CircleDot } from "@/core/icons";
import { stages } from "../lib/execution";

const tone = tv({
  base: "inline-flex items-center gap-1.5 text-sm",
  variants: {
    stage: {
      draft: "text-muted",
      ready: "text-feature",
      todo: "text-muted",
      in_progress: "text-stage-in-progress",
      in_review: "text-stage-in-review",
      implemented: "text-stage-implemented",
      ready_for_test: "text-pbi",
      approved_for_release: "text-link",
      completed: "text-stage-done",
      done: "text-stage-done",
      cancelled: "text-muted",
    } satisfies Record<Stage, string>,
  },
});

const icons: Record<Stage, typeof Circle> = {
  draft: CircleDashed,
  ready: Circle,
  todo: Circle,
  in_progress: CircleDot,
  in_review: CircleDot,
  implemented: CircleDot,
  ready_for_test: CircleDot,
  approved_for_release: CircleDot,
  completed: CircleCheck,
  done: CircleCheck,
  cancelled: CircleDashed,
};
export function WorkStatus({ stage }: { stage: Stage }) {
  const Icon = icons[stage];
  return (
    <span className={tone({ stage })}>
      <Icon aria-hidden="true" size={16} className="shrink-0" />
      {stages[stage]}
    </span>
  );
}

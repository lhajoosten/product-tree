import { tv } from "tailwind-variants";
import { useListOrigin } from "../hooks/use-list-origin";
import { Link } from "@tanstack/react-router";
import type { Draft, SprintPlan, TreeSnapshot } from "@/api/generated/types.gen";
import { useWorkSelection } from "../hooks/use-work-selection";
import { workReferences } from "../lib/work-reference";
import { findRow } from "../hooks/use-restore-row";

type Props = {
  tree: TreeSnapshot;
  scoped: Draft[];
} & (
  | { kind: "sprint"; plan?: SprintPlan; planning: boolean; choose: (id: string) => Promise<void> }
  | { kind: "backlog"; visible: Draft[]; reveal: (item: Draft) => void }
);

const action = tv({
  base: "inline-flex min-h-9 items-center rounded-md px-2 font-medium text-link hover:underline wrap-anywhere",
});

export function SelectionNotice(props: Props) {
  const { remember } = useListOrigin();
  const { id, clear } = useWorkSelection();
  if (!id) return null;
  const item = props.tree.pbis.find((candidate) => candidate.id === id);
  if (!item) return null;
  const inScope = props.scoped.some((candidate) => candidate.id === id);
  const sprint = props.tree.sprints?.find((plan) => plan.pbi_ids.includes(id));
  let reason = "Outside this branch or release.";
  let control = (
    <Link
      from="/workspaces/$workspaceId/products/$productId"
      hash={"product/pbi/" + id}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        remember(id, event.currentTarget.closest("[data-product-content]")?.scrollTop ?? 0);
      }}
      search={({ sprint: current, board, planning }) => ({ sprint: current, board, planning })}
      className={action()}
    >
      Open selected PBI
    </Link>
  );
  if (inScope && props.kind === "backlog") {
    if (props.visible.some((candidate) => candidate.id === id)) return null;
    reason = "Hidden by backlog filters.";
    control = (
      <button
        type="button"
        className={action()}
        onClick={() => {
          props.reveal(item);
          requestAnimationFrame(() => findRow(document.body, id)?.focus());
        }}
      >
        Reveal in backlog
      </button>
    );
  } else if (inScope && props.kind === "sprint") {
    if (props.plan && sprint?.id === props.plan.id) return null;
    if (props.planning && sprint?.state !== "closed") return null;
    if (sprint) {
      reason = "In another sprint.";
      control = (
        <button type="button" className={action()} onClick={() => void props.choose(sprint.id)}>
          Go to {sprint.name}
        </button>
      );
    } else reason = "No sprint assigned.";
  }
  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-2 bg-inset px-3 py-1 text-sm">
      <output className="min-w-0 flex-1 basis-56 wrap-anywhere">
        <span className="identifier">{workReferences(props.tree.pbis, "P")(id)}</span>
        {" · "}
        {item.name} <span className="text-muted"> · {reason}</span>
      </output>
      {control}
      <button type="button" className={action()} onClick={clear}>
        Clear selection
      </button>
    </div>
  );
}

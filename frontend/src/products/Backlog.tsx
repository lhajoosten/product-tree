import { useRouter } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { PbiInspector } from "./PbiInspector";
import { PageHeading } from "../PageHeading";
import type { Draft, TreeSnapshot, WorkspaceSummary } from "../api/generated/types.gen";
import { swapPriority } from "../api/tree";
import { useIdentityAction } from "../identity/action";
import { AccessFeedback, ActionFeedback } from "../identity/controls";
import { backlogItems, type Branch } from "./hierarchy";

type Props = {
  workspace: WorkspaceSummary;
  productId: string;
  tree: TreeSnapshot;
  scope: Branch | undefined;
};

function Move({
  direction,
  name,
  disabled,
  move,
}: {
  direction: "up" | "down";
  name: string;
  disabled: boolean;
  move: () => void;
}) {
  return (
    <button
      aria-label={"Move " + name + " " + direction}
      aria-disabled={disabled}
      className="grid size-9 place-items-center rounded-lg border border-[#d7e4dc] text-teal-900 hover:bg-emerald-50 aria-disabled:cursor-default aria-disabled:border-transparent aria-disabled:text-slate-400 aria-disabled:hover:bg-transparent"
      onClick={() => {
        if (!disabled) move();
      }}
    >
      <svg
        aria-hidden="true"
        width="17"
        height="17"
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={direction === "up" ? "" : "rotate-180"}
      >
        <path d="M10 16V4M4 10l6-6 6 6" />
      </svg>
    </button>
  );
}

function locations(tree: TreeSnapshot) {
  const epics = new Map(tree.epics.map((item) => [item.id, item.name]));
  const features = new Map(
    tree.features.map((item) => [item.id, epics.get(item.epic_id) + " / " + item.name]),
  );
  const releases = new Map(tree.releases.map((item) => [item.id, item.name]));
  return { features, releases };
}

function useInspection(items: Draft[]) {
  const [selection, select] = useState<{ id: string; opener: HTMLButtonElement }>();
  if (!selection) return { select };
  // Resolve the current row again after a priority save refreshes the snapshot.
  const index = items.findIndex((item) => item.id === selection.id);
  if (index === -1) {
    select(undefined);
    return { select };
  }
  function dismiss() {
    selection?.opener.focus({ preventScroll: true });
    select(undefined);
  }
  return { select, inspection: { item: items[index], position: index + 1, onDismiss: dismiss } };
}

export function Backlog({ workspace, productId, tree, scope }: Props) {
  const router = useRouter();
  const action = useIdentityAction();
  const items = useMemo(() => backlogItems(tree, scope), [tree, scope]);
  const { features, releases } = useMemo(() => locations(tree), [tree]);
  const { select, inspection } = useInspection(items);
  function move(item: Draft, neighbor: Draft) {
    void action.run(async () => {
      // Keep displaying the last confirmed order until we can read the committed snapshot.
      try {
        await swapPriority(workspace.id, productId, item, neighbor);
      } finally {
        await router.invalidate({ sync: true });
      }
    }, "Could not save this priority change. Review the backlog and try again.");
  }
  return (
    <div className="mt-6 max-w-4xl">
      <PageHeading focus>Backlog</PageHeading>
      <AccessFeedback />
      {action.feedback && (
        <div className="mt-4">
          <ActionFeedback feedback={action.feedback} />
        </div>
      )}
      {scope && (
        <>
          <div className="mt-3 flex flex-wrap items-baseline justify-between gap-2 text-sm text-slate-600">
            <span>
              <strong className="font-semibold text-teal-900">{scope.name}</strong> · {items.length}{" "}
              {items.length === 1 ? "PBI" : "PBIs"}
            </span>
            <span>Highest priority first</span>
          </div>
          {items.length === 0 ? (
            <p className="mt-6 rounded-xl border border-dashed border-[#b8cec1] p-6 text-center text-sm text-slate-600">
              No PBIs in this selection.
            </p>
          ) : (
            <ol
              aria-label="Prioritized PBIs"
              aria-busy={action.busy}
              className="mt-5 divide-y divide-[#d7e4dc] border-y border-[#d7e4dc]"
            >
              {items.map((item, index) => (
                <li
                  key={item.id}
                  className="grid grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-2 py-4 has-[button[aria-expanded=true]]:bg-emerald-50 sm:flex"
                >
                  <span className="row-span-2 min-w-5 text-center text-sm font-medium text-slate-500 tabular-nums">
                    {index + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <h2 className="font-semibold">
                      <button
                        className="cursor-pointer rounded-sm text-left wrap-anywhere hover:text-teal-800 hover:underline aria-expanded:text-teal-800"
                        aria-haspopup="dialog"
                        aria-expanded={inspection?.item.id === item.id}
                        onClick={(event) => select({ id: item.id, opener: event.currentTarget })}
                      >
                        {item.name}
                      </button>
                    </h2>
                    <p className="mt-1 text-xs text-slate-600">{features.get(item.feature_id)}</p>
                  </div>
                  <span className="col-start-2 row-start-2 w-fit rounded-md sm:max-w-[25%] bg-[#e8f3ec] px-2 py-1 text-xs font-medium text-teal-900">
                    {item.release_id ? releases.get(item.release_id) : "Unscheduled"}
                  </span>
                  {workspace.role !== "viewer" && (
                    <div className="col-start-3 row-span-2 row-start-1 flex shrink-0 flex-col gap-1 sm:flex-row">
                      <Move
                        direction="up"
                        name={item.name}
                        disabled={action.busy || index === 0}
                        move={() => move(item, items[index - 1])}
                      />
                      <Move
                        direction="down"
                        name={item.name}
                        disabled={action.busy || index === items.length - 1}
                        move={() => move(item, items[index + 1])}
                      />
                    </div>
                  )}
                </li>
              ))}
            </ol>
          )}
          {inspection && (
            <PbiInspector
              key={inspection.item.id}
              {...inspection}
              tree={tree}
              byProduct={scope.key.split("/")[0] === "product"}
              count={items.length}
            />
          )}
        </>
      )}
    </div>
  );
}

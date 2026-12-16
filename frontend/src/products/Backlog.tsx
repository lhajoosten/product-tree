import { useRouter } from "@tanstack/react-router";
import { useMemo } from "react";
import { PbiList } from "./PbiList";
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

export function Backlog({ workspace, productId, tree, scope }: Props) {
  const router = useRouter();
  const action = useIdentityAction();
  const items = useMemo(() => backlogItems(tree, scope), [tree, scope]);
  function move(item: Draft, neighbor: Draft) {
    void action.run(async () => {
      // Keep displaying the last confirmed order until we can read the committed snapshot.
      try {
        await swapPriority(workspace.id, productId, item, neighbor);
      } finally {
        await router.invalidate({ sync: true });
      }
      return "Backlog priority updated.";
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
          <PbiList
            tree={tree}
            scope={scope}
            items={items}
            busy={action.busy}
            label="Prioritized PBIs"
            empty="No PBIs in this selection."
            renderActions={(item, index) =>
              workspace.role !== "viewer" && (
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
              )
            }
          />
        </>
      )}
    </div>
  );
}

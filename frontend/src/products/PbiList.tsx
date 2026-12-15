import { useMemo, useState, type ReactNode } from "react";
import type { Draft, TreeSnapshot } from "../api/generated/types.gen";
import type { Branch } from "./hierarchy";
import { PbiInspector } from "./PbiInspector";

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

type Props = {
  tree: TreeSnapshot;
  scope: Branch;
  items: Draft[];
  busy: boolean;
  label: string;
  empty: string;
  renderActions: (item: Draft, index: number) => ReactNode;
};

export function PbiList({ tree, scope, items, busy, label, empty, renderActions }: Props) {
  const { features, releases } = useMemo(() => locations(tree), [tree]);
  const { select, inspection } = useInspection(items);
  if (!items.length)
    return (
      <p className="mt-6 rounded-xl border border-dashed border-[#b8cec1] p-6 text-center text-sm text-slate-600">
        {empty}
      </p>
    );
  return (
    <>
      <ol
        aria-label={label}
        aria-busy={busy}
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
            {renderActions(item, index)}
          </li>
        ))}
      </ol>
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
  );
}

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type {
  TreeSnapshot,
  SprintClosure,
  SprintPlan,
  CloseSprint,
  SprintOutcome,
} from "@/api/generated/types.gen";
import { Select } from "@/core/ui/Select";
import { actionButton } from "@/core/ui/controls";
import { WorkStatus } from "./WorkStatus";

function unfinished(item: SprintOutcome) {
  return item.stage !== "done" && item.stage !== "cancelled";
}

function Counts({ items }: { items: SprintOutcome[] }) {
  const done = items.filter((i) => i.stage === "done").length;
  const remaining = items.filter(unfinished).length;
  return (
    <p className="my-3 text-sm text-muted">
      Full sprint · {done} done · {remaining} unfinished · {items.length - remaining - done}{" "}
      cancelled
    </p>
  );
}

function Outcomes({ items, destination }: { items: SprintOutcome[]; destination: string }) {
  return (
    <ul className="my-4 divide-y divide-divider border-y border-divider text-sm">
      {items.map((item) => (
        <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
          <span className="min-w-0 flex-auto wrap-anywhere">
            {item.name}
            <small className="block text-muted">
              {item.estimate_minutes ? item.estimate_minutes + " min" : "Unestimated"} ·{" "}
              {unfinished(item) ? destination : "Stays in sprint"}
            </small>
          </span>
          <WorkStatus stage={item.stage} />
        </li>
      ))}
    </ul>
  );
}
export function SprintHistory({ plan, closure }: { plan: SprintPlan; closure: SprintClosure }) {
  return (
    <section aria-label="Sprint history" className="mt-5">
      <h2 className="text-xl font-semibold wrap-anywhere">{plan.name} · Closed</h2>
      <p className="my-2 wrap-anywhere">{plan.goal}</p>
      <p className="text-sm text-muted">
        Outcomes on {closure.closed_at.slice(0, 10)} ·{" "}
        {plan.capacity_minutes ? plan.capacity_minutes + " min capacity" : "No capacity set"}
      </p>
      <Counts items={closure.items} />
      <Outcomes
        items={closure.items}
        destination={"Carried to " + (closure.destination_name ?? "Backlog")}
      />
    </section>
  );
}

type Props = {
  tree: TreeSnapshot;
  plan: SprintPlan;
  busy: boolean;
  close: () => void;
  save: (value: CloseSprint) => void;
  children: ReactNode;
};
export function ClosePlan({ tree, plan, busy, close, save, children }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [destination, setDestination] = useState("");
  useLayoutEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  const items = outcomes(tree, plan);
  const plans = tree.sprints?.filter((s) => s.state === "planned") ?? [];
  const selected = plans.find((s) => s.id === destination);
  const target = selected?.name ?? "Backlog";
  const body: CloseSprint = {
    kind: "close",
    version: plan.version ?? 0,
    items,
    destination_id: selected?.id ?? null,
    destination_version: selected ? (selected.version ?? 0) : null,
  };
  return (
    <dialog
      aria-label="Close sprint"
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
      className="fixed inset-0 m-auto max-h-[90dvh] w-[min(32rem,92vw)] overflow-y-auto rounded-xl border border-divider bg-raised p-5 text-foreground shadow-xl backdrop:bg-black/50"
    >
      <h2 className="text-xl font-semibold wrap-anywhere">Close {plan.name}?</h2>
      <Counts items={items} />
      {items.some(unfinished) && (
        <Select
          label="Move unfinished work to"
          options={[
            { value: "", label: "Backlog · no sprint" },
            ...plans.map((s) => ({ value: s.id, label: s.name })),
          ]}
          value={destination}
          disabled={busy}
          onValueChange={setDestination}
        />
      )}
      <Outcomes items={items} destination={"Move to " + target} />
      <p className="text-sm text-muted">
        Closing is final. Release and backlog priority stay the same.
      </p>
      {children}
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <button className={actionButton({ tone: "secondary" })} disabled={busy} onClick={close}>
          Cancel
        </button>
        <button className={actionButton()} disabled={busy} onClick={() => save(body)}>
          Confirm closure
        </button>
      </div>
    </dialog>
  );
}

function outcomes(tree: TreeSnapshot, plan: SprintPlan): SprintOutcome[] {
  const included = new Set(plan.pbi_ids);
  return tree.pbis
    .filter((i) => included.has(i.id))
    .map((p) => ({
      id: p.id,
      name: p.name,
      stage: p.stage ?? "draft",
      estimate_minutes: p.estimate_minutes ?? null,
      release_id: p.release_id ?? null,
    }));
}

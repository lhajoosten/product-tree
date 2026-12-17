import { useState, useRef, useLayoutEffect, useContext, type ReactNode } from "react";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";
import { ActionFeedback } from "@/features/identity/components/controls";
import { skipped } from "@/core/query/query";
import { actionButton, controlInput } from "@/core/ui/controls";
import { Button } from "@/core/ui/Button";
import { useAppForm, useStore } from "@/core/form/use-app-form";
import { DialogNotifications } from "@/core/components/Feedback";
import type { TreeSnapshot } from "@/api/generated/types.gen";
import {
  Ordering,
  orderable,
  sequence,
  type OrderTarget,
  type OrderingActions,
} from "../lib/ordering";
import { destinations, Moving, type MoveScope } from "../lib/moving";
import { useOrder } from "../hooks/use-order";
import { Explorer, type ExplorerProps } from "./Explorer";

export function OrderedExplorer(props: ExplorerProps) {
  const order = useContext(Ordering);
  return (
    <Explorer {...props} connectDrag={(item) => order?.drag({ ...item, itemKey: item.key })} />
  );
}

type Source = { item: OrderTarget; order: ReturnType<typeof sequence>; parents: Set<string> };
type Preview = { item: OrderTarget; sequence: ReturnType<typeof sequence>; target: string };
type Context = { scope: MoveScope; tree: TreeSnapshot; enabled: boolean; children: ReactNode };

function parentTargets(tree: TreeSnapshot, item: OrderTarget) {
  const { kind } = item;
  if (kind !== "feature" && kind !== "pbi" && kind !== "task") return new Set<string>();
  const { source, items } = destinations(tree, { ...item, kind });
  return new Set(
    items.filter((t) => t.id !== source && !("disabled" in t && t.disabled)).map((t) => t.id),
  );
}

function dropAction({ item, order, parents }: Source, target: OrderTarget) {
  if (item.id === target.id) return undefined;
  if (item.kind === target.kind)
    return order.slots.some((row) => row.id === target.id) ? "rank" : undefined;
  if (!parents.has(target.id)) return undefined;
  if (item.kind === "feature" && target.kind === "epic") return "feature";
  if (item.kind === "pbi" && target.kind === "feature") return "pbi";
  if (item.kind === "task" && target.kind === "pbi") return "task";
  return undefined;
}

export function OrderProvider({ scope, tree, enabled, children }: Context) {
  const move = useContext(Moving);
  const source = useRef<Source | undefined>(undefined);
  const [preview, set] = useState<Preview>();
  function open(item: OrderTarget, visible?: readonly string[], target = item.id) {
    const order = sequence(tree, scope.productId, item, visible);
    if (order.slots.some((row) => row.id === target)) set({ item, sequence: order, target });
  }
  function drop(target: OrderTarget) {
    const start = source.current;
    source.current = undefined;
    if (!start) return;
    const kind = dropAction(start, target);
    if (kind === "rank") set({ item: start.item, sequence: start.order, target: target.id });
    else if (kind) move?.({ ...start.item, kind }, target.id);
  }
  const drag: OrderingActions["drag"] = (item, visible) =>
    orderable(item)
      ? {
          draggable: true,
          onDragStart: (event) => {
            source.current = {
              item,
              order: sequence(tree, scope.productId, item, visible),
              parents: parentTargets(tree, item),
            };
            event.dataTransfer.effectAllowed = "move";
            event.dataTransfer.setData("application/x-product-tree", item.id);
          },
          onDragEnd: () => {
            source.current = undefined;
          },
          onDragOver: (event) => {
            if (!source.current || !dropAction(source.current, item)) return;
            event.preventDefault();
            event.currentTarget.dataset.drop = "true";
            event.dataTransfer.dropEffect = "move";
          },
          onDragLeave: (event) => {
            delete event.currentTarget.dataset.drop;
          },
          onDrop: (event) => {
            event.preventDefault();
            delete event.currentTarget.dataset.drop;
            drop(item);
          },
        }
      : undefined;
  return (
    <Ordering value={enabled ? { open, drag } : undefined}>
      {children}
      {enabled && preview && (
        <PositionDialog preview={preview} scope={scope} close={() => set(undefined)} />
      )}
    </Ordering>
  );
}

function PositionDialog({
  preview,
  scope,
  close,
}: {
  preview: Preview;
  scope: MoveScope;
  close: () => void;
}) {
  const {
    item,
    sequence: { slots, total, change, taskParent },
    target,
  } = preview;
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();
    input.current?.select();
    return () => node?.close();
  }, []);
  const action = useIdentityAction();
  const order = useOrder(scope, taskParent);
  const busy = action.busy || order.busy;
  const initial = slots.find((row) => row.id === target)?.rank;
  const form = useAppForm({
    defaultValues: { position: String(initial) },
    onSubmit: ({ value }) =>
      action.run(async () => {
        const row = slots.find((r) => r.rank === Number(value.position));
        if (row && row.id !== item.id && (await order.run(change(row.id))) !== skipped) close();
      }, "Could not save this order."),
  });
  const position = useStore(form.store, (state) => state.values.position);
  const selected = slots.find((row) => row.rank === Number(position));
  const priority = item.kind === "pbi";
  const label = priority ? "Global rank" : "Sibling position";
  return (
    <dialog
      ref={dialog}
      aria-labelledby="order-title"
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!busy) close();
      }}
      className="fixed inset-0 m-auto max-h-[90dvh] w-[min(26rem,92vw)] space-y-4 overflow-auto rounded-xl border border-divider bg-raised p-5 text-sm wrap-anywhere text-foreground shadow-xl backdrop:bg-black/40"
    >
      <h2 id="order-title" className="text-xl font-semibold">
        {priority ? "Change priority" : "Reorder"} · {item.name}
      </h2>
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy) void form.handleSubmit();
        }}
      >
        <label className="block font-medium">
          {label} · 1 to {total}
          <input
            type="number"
            className={controlInput()}
            ref={input}
            min={1}
            max={total}
            disabled={busy}
            required
            value={position}
            onChange={(event) => form.setFieldValue("position", event.target.value)}
          />
        </label>
        <PositionHint preview={preview} rank={Number(position)} />
        {action.feedback && <ActionFeedback feedback={action.feedback} />}
        <div className="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            className={actionButton({ tone: "secondary" })}
            disabled={busy}
            onClick={close}
          >
            Cancel
          </button>
          <Button
            className={actionButton()}
            loading={action.busy}
            disabled={busy || !selected || selected.id === item.id}
          >
            Save position
          </Button>
        </div>
      </form>
      <DialogNotifications />
    </dialog>
  );
}

function PositionHint({ preview, rank }: { preview: Preview; rank: number }) {
  const {
    item,
    sequence: { slots, total },
  } = preview;
  const current = slots.find((row) => row.id === item.id);
  const target = slots.find((row) => row.rank === rank);
  return (
    <>
      <p>
        {item.kind === "pbi"
          ? "Priority applies to the whole product."
          : "Only this sibling group changes. Backlog priority stays the same."}
      </p>
      {slots.length === 1 && <p>There are no other visible positions in this group.</p>}
      {slots.length < total && (
        <p className="text-muted">
          Hidden items keep their positions. Visible positions ·{" "}
          {slots.map((s) => s.rank).join(", ")}
        </p>
      )}
      <output className="block rounded-lg bg-inset p-3">
        {!target
          ? "Choose a visible position."
          : target === current
            ? "Current position · " + target.rank
            : "Move from " + current?.rank + " to " + target.rank + " · " + target.name}
      </output>
    </>
  );
}

import { useId, useLayoutEffect, useRef, useState } from "react";
import type { Draft, TreeSnapshot, WorkspaceSummary } from "@/api/generated/types.gen";
import { readTree } from "@/api/tree";
import { skipped, useAppMutation } from "@/core/query/query";
import { Button } from "@/core/ui/Button";
import { Select } from "@/core/ui/Select";
import { actionButton } from "@/core/ui/controls";
import { ActionFeedback } from "@/features/identity/components/controls";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";
import { useWorkOnline } from "../hooks/use-work-online";
import { useTreeWrite } from "../hooks/use-tree-write";
import {
  applyChanges,
  destinations,
  estimate,
  previewChanges,
  writeChange,
  type Change,
  type Destination,
} from "../lib/batch-planning";

type Props = {
  accountId: string;
  workspace: WorkspaceSummary;
  productId: string;
  tree: TreeSnapshot;
  selected: Draft[];
  busy: boolean;
  close: () => void;
};

export function BatchTrigger({
  empty,
  active,
  busy,
  toggle,
}: {
  empty: boolean;
  active: boolean;
  busy: boolean;
  toggle: () => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const wasActive = useRef(false);
  useLayoutEffect(() => {
    if (wasActive.current && !active) trigger.current?.focus({ preventScroll: true });
    wasActive.current = active;
  }, [active]);
  return (
    <button
      type="button"
      ref={trigger}
      aria-disabled={empty}
      aria-pressed={active}
      disabled={busy}
      onClick={() => {
        if (!empty) toggle();
      }}
      className="min-h-10 rounded-md px-2 text-sm font-medium text-muted hover:bg-hover aria-disabled:opacity-50 aria-pressed:bg-selection aria-pressed:text-link"
    >
      Select PBIs
    </button>
  );
}

export function SelectPbi({
  name,
  checked,
  busy,
  toggle,
}: {
  name: string;
  checked: boolean;
  busy: boolean;
  toggle: (checked: boolean) => void;
}) {
  return (
    <label className="grid size-8 shrink-0 cursor-pointer place-items-center">
      <input
        type="checkbox"
        className="size-4 accent-action"
        checked={checked}
        disabled={busy}
        aria-label={"Select " + name}
        onChange={(event) => toggle(event.currentTarget.checked)}
      />
    </label>
  );
}

export function BatchControls(props: Props) {
  const [open, setOpen] = useState(false);
  const { selected, busy, close } = props;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
      <output className="font-medium tabular-nums">{selected.length} selected</output>
      <button
        type="button"
        className={actionButton()}
        aria-haspopup="dialog"
        disabled={busy || !selected.length}
        onClick={() => setOpen(true)}
      >
        Edit planning
      </button>
      <button
        type="button"
        className="min-h-10 text-link hover:underline"
        disabled={busy}
        onClick={close}
      >
        Cancel
      </button>
      {open && <PlanningDialog {...props} cancel={() => setOpen(false)} />}
    </div>
  );
}

function PlanningDialog({
  accountId,
  workspace,
  productId,
  tree,
  selected,
  busy,
  close,
  cancel,
}: Props & { cancel: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [snapshot] = useState({ tree, selected });
  const [kind, setKind] = useState<Destination["kind"]>("sprint");
  const [destination, setDestination] = useState("");
  const [results, setResults] = useState<Change[]>();
  const options = destinations(snapshot.tree, kind);
  const target = options.find((option) => option.id === destination);
  const rows = results ?? (target ? previewChanges(snapshot.tree, snapshot.selected, target) : []);
  const eligible = rows.filter((row) => row.status === "ready" || row.status === "failed");
  const online = useWorkOnline();
  const controller = useRef<AbortController | null>(null);
  const visible = useRef(new Set<string>());
  useLayoutEffect(() => {
    visible.current = new Set(selected.map((item) => item.id));
  }, [selected]);
  useLayoutEffect(() => {
    const node = ref.current;
    controller.current = new AbortController();
    node?.showModal();
    return () => {
      controller.current?.abort();
      visible.current.clear();
      node?.close();
    };
  }, []);
  const action = useIdentityAction();
  const mutation = useAppMutation({
    ...useTreeWrite(accountId, workspace.id, productId),
    mutationFn: (to: Destination) => {
      const session = controller.current;
      if (!session || session.signal.aborted) return Promise.resolve();
      return applyChanges(rows, to, {
        read: () => readTree(workspace.id, productId, session.signal),
        visible: (id) => workspace.role !== "viewer" && visible.current.has(id),
        write: (row) => {
          session.signal.throwIfAborted();
          if (!navigator.onLine) throw new Error("Offline");
          return writeChange(workspace.id, productId, row, to);
        },
        report: setResults,
      });
    },
  });
  const working = busy || action.busy || mutation.busy;
  const dismiss = results ? close : cancel;
  function submit() {
    if (!online || !target || working || !eligible.length || workspace.role === "viewer") return;
    void action.run(
      async () => (await mutation.run(target)) !== skipped,
      "Could not refresh the plan. Check your connection and try again.",
    );
  }
  return (
    <dialog
      ref={ref}
      aria-labelledby={title}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!working) dismiss();
      }}
      className="fixed inset-0 m-auto max-h-[90dvh] w-[calc(100vw-2rem)] max-w-xl overflow-auto rounded-xl border border-divider bg-raised p-5 text-left text-sm text-foreground shadow-xl backdrop:bg-scrim"
    >
      <h2 id={title} className="text-lg font-semibold">
        Edit planning · {snapshot.selected.length} selected
      </h2>
      <div className="my-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Select
          label="Change"
          value={kind}
          disabled={working || !!results}
          options={[
            { value: "sprint", label: "Sprint" },
            { value: "release", label: "Release" },
          ]}
          onValueChange={(value) => {
            setKind(value);
            setDestination("");
          }}
        />
        <Select
          label={"Destination " + kind}
          value={destination}
          disabled={working || !!results || !options.length}
          options={[
            { value: "", label: options.length ? "Choose a " + kind : "No available " + kind },
            ...options.map(({ id, name }) => ({ value: id, label: name })),
          ]}
          onValueChange={setDestination}
        />
      </div>
      <p className="text-muted">
        {kind === "sprint" ? "Release assignments" : "Sprint memberships"} and backlog rank stay the
        same.
      </p>
      {target && (
        <ul className="mt-3 divide-y divide-divider">
          {rows.map(({ item, from, status, message }) => (
            <li
              key={item.id}
              className="flex flex-wrap items-center justify-between gap-2 py-2 wrap-anywhere"
            >
              <div className="min-w-0 flex-auto">
                <strong className="font-medium">{item.name}</strong> · {estimate(item)}
                <p className="text-muted">
                  {from} → {target.name}
                </p>
              </div>
              <span
                data-status={status}
                className="text-xs font-medium data-[status=failed]:text-error data-[status=skipped]:text-warning"
              >
                {status === "skipped" && "Skipped · "}
                {message}
              </span>
            </li>
          ))}
        </ul>
      )}
      {!online && (
        <output className="mt-3 block text-warning">
          Offline. Reconnect before saving changes.
        </output>
      )}
      {action.feedback && <ActionFeedback feedback={action.feedback} />}
      <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
        {results && (
          <output className="mr-auto">
            {rows.filter((row) => row.status === "saved").length} saved
          </output>
        )}
        <button
          type="button"
          className={actionButton({ tone: "secondary" })}
          disabled={working}
          onClick={dismiss}
        >
          {results ? "Done" : "Cancel"}
        </button>
        {(!results || eligible.length > 0) && (
          <Button
            type="button"
            className={actionButton()}
            disabled={!online || working || !eligible.length}
            loading={action.busy}
            onClick={submit}
          >
            {results ? "Retry failed" : "Apply"} ({eligible.length})
          </Button>
        )}
      </div>
    </dialog>
  );
}

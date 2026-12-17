import { DuplicateProvider } from "./Duplicate";
import { OrderProvider } from "./Reorder";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Draft, TreeSnapshot, Specification } from "@/api/generated/types.gen";
import type { Move } from "@/api/tree";
import { skipped } from "@/core/query/query";
import { actionButton } from "@/core/ui/controls";
import { Button } from "@/core/ui/Button";
import { Select } from "@/core/ui/Select";
import { Checkbox } from "@/core/ui/Checkbox";
import { DialogNotifications } from "@/core/components/Feedback";
import { ActionFeedback } from "@/features/identity/components/controls";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";
import { useSpecification } from "../hooks/use-specification";
import { useMove } from "../hooks/use-move";
import {
  Moving,
  eligible,
  parent,
  plan,
  destinations,
  taskBlocked,
  type MoveScope,
  type Movable,
} from "../lib/moving";

type Preview = { tree: TreeSnapshot; item: Movable; destination?: string };
type Context = MoveScope & { tree: TreeSnapshot; enabled: boolean; children: ReactNode };
export function MoveProvider({ tree, enabled, children, ...scope }: Context) {
  const [preview, set] = useState<Preview>();
  function open(item: Movable, destination?: string) {
    set({ tree, item, destination });
  }
  return (
    <Moving value={enabled ? open : undefined}>
      <OrderProvider scope={scope} tree={tree} enabled={enabled}>
        <DuplicateProvider tree={tree} scope={scope} enabled={enabled}>
          {children}
        </DuplicateProvider>
      </OrderProvider>
      {enabled && preview && <MoveDialog {...preview} scope={scope} close={() => set(undefined)} />}
    </Moving>
  );
}

type DialogProps = Preview & { scope: MoveScope; close: () => void };
function choices(tree: TreeSnapshot, item: Movable, destination: string) {
  const { source, label, items } = destinations(tree, item);
  const from = items.find((i) => i.id === source);
  const options = items
    .filter((i) => i.id !== source)
    .map((i) => ({ value: i.id, label: i.name, disabled: "disabled" in i && i.disabled }));
  const blocked = item.kind === "task" ? taskBlocked(tree, item.id) : undefined;
  const parents = item.kind === "task" && source ? [source, destination].filter(Boolean) : [];
  return { source, label, options, from, blocked, parents };
}
function MoveDialog(props: DialogProps) {
  const { tree, item, scope, close } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  const [destination, set] = useState(props.destination ?? "");
  const { source, label, options, from, blocked, parents } = choices(tree, item, destination);
  const action = useIdentityAction();
  const move = useMove(scope, parents);
  const busy = move.busy || action.busy;
  function save(change: Move) {
    void action.run(async () => {
      if ((await move.run(change)) !== skipped) close();
    }, "Could not move this item.");
  }
  return (
    <dialog
      ref={dialog}
      aria-labelledby="move-title"
      onCancel={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!busy) close();
      }}
      className="fixed inset-0 m-auto max-h-[90dvh] w-[min(30rem,92vw)] space-y-4 overflow-auto rounded-xl border border-divider bg-raised p-5 text-sm wrap-anywhere text-foreground shadow-xl backdrop:bg-black/40"
    >
      <h2 id="move-title" className="text-xl font-semibold">
        Move {item.name}
      </h2>
      <p className="text-muted">From {from?.name}</p>
      <MoveOptions
        label={label}
        options={options}
        destination={destination}
        choose={set}
        busy={busy}
        blocked={blocked}
      />
      {action.feedback && <ActionFeedback feedback={action.feedback} />}
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-3 [&>:not(button)]:col-span-full">
        {!blocked && source && destination && (
          <Effects
            key={destination}
            preview={props}
            source={source}
            destination={destination}
            busy={busy}
            save={save}
          />
        )}
        <button
          type="button"
          className={actionButton({ tone: "secondary", className: "justify-self-end" })}
          disabled={busy}
          onClick={close}
        >
          Cancel
        </button>
      </div>
      <DialogNotifications />
    </dialog>
  );
}

function MoveOptions({
  label,
  options,
  destination,
  choose,
  busy,
  blocked,
}: {
  label: string;
  options: { value: string; label: string; disabled: boolean }[];
  destination: string;
  choose: (id: string) => void;
  busy: boolean;
  blocked?: string;
}) {
  if (blocked) return <output>{blocked}</output>;
  if (!options.some((o) => !o.disabled))
    return <output>There is no other eligible parent in this product.</output>;
  return (
    <Select
      disabled={busy}
      label={label}
      value={destination}
      onValueChange={choose}
      options={[{ value: "", label: "Choose a destination" }, ...options]}
    />
  );
}

type EffectsProps = {
  preview: DialogProps;
  source: string;
  destination: string;
  busy: boolean;
  save: (change: Move) => void;
};
function Effects(props: EffectsProps) {
  const {
    preview: { tree, item },
    source,
    destination,
  } = props;
  if (item.kind === "task") {
    const from = tree.pbis.find((p) => p.id === source);
    const to = tree.pbis.find((p) => p.id === destination);
    if (!from || !to || !eligible(from) || !eligible(to))
      return <output>Reopen protected work before moving tasks.</output>;
    return <TaskPreview {...props} from={from} to={to} />;
  }
  return <BranchPreview {...props} />;
}
function BranchPreview(props: EffectsProps) {
  const {
    preview: { tree, item },
    source,
    destination,
    save,
    busy,
  } = props;
  const ids = { id: item.id, source_id: source, destination_id: destination };
  if (item.kind === "feature") {
    const feature = tree.features.find((f) => f.id === item.id);
    if (!feature) return null;
    const pbis = new Set(tree.pbis.filter((p) => p.feature_id === feature.id).map((p) => p.id));
    const nested = pbis.size + (tree.tasks?.filter((t) => pbis.has(t.pbi_id)).length ?? 0);
    const releases = tree.releases.filter((r) => feature.release_ids.includes(r.id));
    return (
      <>
        <p>Nested items · {nested}. History, priority, release and sprint stay the same.</p>
        {releases.length > 0 && (
          <p>Both epics will be in scope for {releases.map((r) => r.name).join(", ")}.</p>
        )}
        <Button
          disabled={busy}
          className={actionButton()}
          onClick={() => save({ kind: "feature", ...ids, release_ids: feature.release_ids })}
        >
          Move feature
        </Button>
      </>
    );
  }
  const pbi = tree.pbis.find((p) => p.id === item.id);
  if (!pbi) return null;
  const current = plan(tree, pbi);
  return (
    <>
      <p className="font-medium">
        To {tree.features.find((f) => f.id === destination)?.name} · {current.label}
      </p>
      <p>
        Tasks, history, backlog priority, release and sprint stay with this PBI.{" "}
        {pbi.release_id && "The new branch joins its release. The previous branch stays in scope."}
      </p>
      <Button
        disabled={busy}
        className={actionButton()}
        onClick={() =>
          save({ kind: "pbi", ...ids, release_id: pbi.release_id, sprint_id: current.sprint_id })
        }
      >
        Move PBI
      </Button>
    </>
  );
}

type TaskProps = EffectsProps & { from: Draft; to: Draft };
function TaskPreview(props: TaskProps) {
  const {
    preview: { scope, item },
  } = props;
  const path = { workspace_id: scope.workspaceId, product_id: scope.productId };
  const current = useSpecification(scope.accountId, { ...path, pbi_id: props.from.id });
  const next = useSpecification(scope.accountId, { ...path, pbi_id: props.to.id });
  if (current.isError || next.isError)
    return (
      <button
        type="button"
        className={actionButton({ tone: "secondary" })}
        onClick={() => {
          void current.refetch();
          void next.refetch();
        }}
      >
        Retry loading criteria
      </button>
    );
  if (current.isPending || next.isPending) return <output>Loading both revisions…</output>;
  const task = current.data.tasks.find((t) => t.id === item.id);
  if (!task) return <p role="alert">This task has moved. Reload to review its new parent.</p>;
  const old = current.data.criteria
    .filter((c) => task.criterion_ids.includes(c.id))
    .map((c) => c.text);
  return (
    <TaskLinks
      {...props}
      key={current.data.revision + "-" + next.data.revision}
      revision={current.data.revision}
      old={old}
      next={next.data}
    />
  );
}

function TaskLinks({
  from,
  to,
  preview: { tree, item },
  revision,
  old,
  next,
  save,
  busy,
}: TaskProps & { revision: number; old: string[]; next: Specification }) {
  const [links, set] = useState<string[]>([]);
  const [none, confirm] = useState(false);
  const source = parent(tree, from, revision);
  const destination = parent(tree, to, next.revision);
  return (
    <>
      <div className="rounded-lg bg-inset p-3">
        <p>
          From · Revision {revision} · {plan(tree, from).label}
        </p>
        <p>
          To {to.name} · Revision {next.revision} · {plan(tree, to).label}
        </p>
      </div>
      <p>The task follows the new PBI’s plan. Both draft revisions advance.</p>
      {old.length > 0 && <p>Links to replace · {old.join(" · ")}</p>}
      <fieldset className="min-w-0 space-y-2" disabled={busy}>
        <legend className="mb-1 font-semibold">New acceptance criteria</legend>
        {next.criteria.map((c) => (
          <Checkbox
            key={c.id}
            checked={links.includes(c.id)}
            onChange={(checked) => {
              confirm(false);
              set(checked ? [...links, c.id] : links.filter((id) => id !== c.id));
            }}
          >
            {c.text}
          </Checkbox>
        ))}
        <Checkbox
          checked={none}
          onChange={(checked) => {
            set([]);
            confirm(checked);
          }}
        >
          Move without criterion links
        </Checkbox>
      </fieldset>
      <Button
        className={actionButton()}
        disabled={busy || (!links.length && !none)}
        onClick={() =>
          save({ kind: "task", id: item.id, source, destination, criterion_ids: links })
        }
      >
        Move task
      </Button>
    </>
  );
}

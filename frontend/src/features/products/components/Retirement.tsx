import { useState, useRef, useContext, useLayoutEffect, type ReactNode } from "react";
import { MoveProvider } from "./Move";
import type { TreeSnapshot, Impact, RetirementTarget } from "@/api/generated/types.gen";
import { Archive } from "@/core/icons";
import { DialogNotifications } from "@/core/components/Feedback";
import { Button } from "@/core/ui/Button";
import { actionButton } from "@/core/ui/controls";
import { skipped } from "@/core/query/query";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";
import { ActionFeedback } from "@/features/identity/components/controls";
import { useImpact } from "../hooks/use-impact";
import { useRecovery } from "../hooks/use-recovery";
import { useRetire } from "../hooks/use-retire";
import type { MoveScope } from "../lib/moving";
import { CanRetireProduct, Retiring, type RetirementAction } from "../lib/retirement";
import { WorkStatus } from "./WorkStatus";

type Context = { scope: MoveScope; selected: string[]; home: () => void };
export function RetirementProvider({
  children,
  owner,
  enabled,
  tree,
  ...context
}: Context & { tree: TreeSnapshot; children: ReactNode; enabled: boolean; owner: boolean }) {
  const [target, set] = useState<RetirementAction>();
  return (
    <Retiring value={enabled ? set : undefined}>
      <MoveProvider {...context.scope} tree={tree} enabled={enabled}>
        <CanRetireProduct value={owner}>{children}</CanRetireProduct>
      </MoveProvider>
      {enabled && target && (
        <RetirementDialog {...context} target={target} close={() => set(undefined)} />
      )}
    </Retiring>
  );
}
export function RecoveryButton() {
  const open = useContext(Retiring);
  return open ? (
    <button
      className="mt-4 flex min-h-10 w-full items-center gap-2 rounded-md px-2 text-sm text-muted hover:bg-explorer-hover hover:text-foreground"
      onClick={() => open("recovery")}
    >
      <Archive size={16} aria-hidden="true" />
      Archive &amp; trash
    </button>
  ) : null;
}
type DialogProps = Context & { target: RetirementAction; close: () => void };
function RetirementDialog(props: DialogProps) {
  const { target, scope, close } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  const action = useIdentityAction();
  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  const listing = target === "recovery";
  const [alternative, setAlternative] = useState(false);
  const trash = !listing && target.state === "trashed" && !alternative;
  const verb = trash ? "Delete" : "Archive";
  return (
    <dialog
      ref={dialog}
      aria-labelledby="retirement-title"
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!action.busy) close();
      }}
      className="fixed inset-0 m-auto max-h-[90dvh] w-[min(30rem,92vw)] space-y-4 overflow-auto rounded-xl border border-divider bg-raised p-5 text-sm wrap-anywhere text-foreground shadow-xl backdrop:bg-black/40"
    >
      <h2 id="retirement-title" className="text-xl font-semibold">
        {listing
          ? "Archive & trash"
          : verb + " " + (target.target.kind === "pbi" ? "PBI" : target.target.kind)}
      </h2>
      {listing ? (
        <Recovery scope={scope} />
      ) : (
        <Preview
          {...props}
          target={target.target}
          trash={trash}
          alternative={() => setAlternative(true)}
          action={action}
        />
      )}
      {listing && (
        <button
          type="button"
          className={actionButton({ tone: "secondary", class: "ml-2" })}
          disabled={action.busy}
          onClick={close}
        >
          Close
        </button>
      )}
      <DialogNotifications />
    </dialog>
  );
}
function Recovery({ scope }: { scope: MoveScope }) {
  const query = useRecovery(scope);
  if (query.isError)
    return (
      <>
        <button className={actionButton()} onClick={() => void query.refetch()}>
          Retry loading archive
        </button>
      </>
    );
  if (query.isPending) return <output>Loading archive…</output>;
  if (!query.data.length) return <p>No archived or deleted items.</p>;
  return (
    <ul className="divide-y divide-divider">
      {query.data.map((row) => (
        <li key={row.id} className="py-2">
          <strong>{row.root.name}</strong>
          <p className="text-muted">
            {row.state === "archived" ? "Archived" : "Trashed"} {row.root.kind} · {row.count} nested{" "}
            {row.count === 1 ? "item" : "items"}
          </p>
        </li>
      ))}
    </ul>
  );
}
function ImpactList({ impact }: { impact: Impact }) {
  const { root, children, links = [] } = impact;
  return (
    <>
      <p className="font-semibold">{root.name}</p>
      <p>
        {children.length
          ? children.length + " nested " + (children.length === 1 ? "item" : "items") + " affected."
          : "No nested items."}
      </p>
      {children.length > 0 && (
        <ul className="max-h-56 divide-y divide-divider overflow-auto rounded-lg bg-inset px-3">
          {children.map((item) => (
            <li key={item.id} className="flex items-center justify-between gap-2 py-2">
              <span>{item.name}</span>
              {item.stage && <WorkStatus stage={item.stage} />}
            </li>
          ))}
        </ul>
      )}
      {links.length > 0 && (
        <details open>
          <summary>Linked work · {links.length}</summary>
          <ul className="max-h-36 overflow-auto text-muted">
            {links.map((link) => (
              <li key={link.id}>
                {link.kind} · {link.name}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
function Protection({
  impact,
  trash,
  alternative,
}: {
  impact: Impact;
  trash: boolean;
  alternative: () => void;
}) {
  if ((impact.root.kind === "sprint" || impact.root.kind === "release") && !impact.archive_blocked)
    return (
      <p>
        Linked PBIs stay in the backlog. They lose this {impact.root.kind} assignment. Other plans
        stay unchanged.
      </p>
    );
  const reason = trash ? impact.blocked : impact.archive_blocked;
  if (!reason)
    return (
      <p className="text-muted">
        {trash
          ? "This item leaves active work. It stays in Trash until restored."
          : "Remove from active views and plans. All history and assignments are kept in Archive & trash."}
      </p>
    );
  return (
    <>
      <output className="block">{reason}</output>
      {trash && !impact.archive_blocked && (
        <button className={actionButton({ tone: "secondary" })} onClick={alternative}>
          Review archive
        </button>
      )}
    </>
  );
}
type PreviewProps = Context & {
  trash: boolean;
  alternative: () => void;
  target: RetirementTarget;
  close: () => void;
  action: ReturnType<typeof useIdentityAction>;
};
function changedSpecification(
  kind: RetirementTarget["kind"],
  impact: Impact | undefined,
  choice: string,
  trash: boolean,
) {
  if (kind === "task") return impact?.parent_id;
  return kind === "pbi" && trash ? choice : null;
}
function decision(impact: Impact, choice: string, trash: boolean) {
  const options = trash ? (impact.destinations ?? []) : [];
  const destination = options.find((item) => item.id === choice);
  const reason = trash ? impact.blocked : impact.archive_blocked;
  return {
    options,
    destination,
    blocked: !destination && reason,
    label: destination ? "Move work and trash parent" : trash ? "Move to trash" : "Archive",
  };
}
function Preview({
  scope,
  target,
  action,
  selected,
  home,
  close,
  trash,
  alternative,
}: PreviewProps) {
  const query = useImpact(scope, target);
  const [choice, choose] = useState("");
  const change = useRetire(
    scope,
    target.kind === "product",
    changedSpecification(target.kind, query.data, choice, trash),
  );
  if (query.isError)
    return (
      <>
        <button className={actionButton()} onClick={() => void query.refetch()}>
          Retry loading impact
        </button>
        <button className={actionButton({ tone: "secondary" })} onClick={close}>
          Cancel
        </button>
      </>
    );
  if (query.isPending) return <output>Checking affected work…</output>;
  const impact = query.data;
  const { options, destination, blocked, label } = decision(impact, choice, trash);
  function confirm() {
    void action.run(async () => {
      const result = await change.run({
        target,
        state: trash ? "trashed" : "archived",
        version: impact.version,
        destination_id: destination?.id,
      });
      if (result === skipped) return;
      if (
        target.kind !== "product" &&
        [impact.root, ...impact.children].some((item) => selected.includes(item.id))
      )
        home();
      close();
    }, "Could not update this item. Reopen to review changes.");
  }
  return (
    <>
      <ImpactList impact={impact} />
      <BranchChoice
        impact={impact}
        options={options}
        destination={destination}
        choose={choose}
        busy={action.busy}
        trash={trash}
        alternative={alternative}
      />
      {action.feedback && <ActionFeedback feedback={action.feedback} />}
      <div className="flex flex-wrap justify-end gap-2">
        <button
          type="button"
          className={actionButton({ tone: "secondary" })}
          disabled={action.busy}
          onClick={close}
        >
          Cancel
        </button>
        {!blocked && (
          <Button
            className={actionButton({ tone: trash ? "danger" : "primary" })}
            disabled={change.busy || action.busy || query.isFetching}
            loading={action.busy}
            onClick={confirm}
          >
            {label}
          </Button>
        )}
      </div>
    </>
  );
}
function hasLinkedTasks(impact: Impact) {
  return impact.root.kind === "pbi" && impact.links?.some((link) => link.kind === "criterion");
}
function BranchChoice({
  impact,
  options,
  destination,
  choose,
  busy,
  trash,
  alternative,
}: {
  impact: Impact;
  options: Impact["children"];
  destination: Impact["root"] | undefined;
  choose: (id: string) => void;
  busy: boolean;
  trash: boolean;
  alternative: () => void;
}) {
  return (
    <>
      {options.length > 0 && (
        <label className="grid gap-2 font-semibold">
          Nested work
          <select
            className="min-h-11 min-w-0 w-full rounded-md border border-divider bg-raised px-3"
            value={destination?.id ?? ""}
            onChange={(event) => choose(event.target.value)}
            disabled={busy}
          >
            <option value="">
              {impact.blocked ? "Choose a destination" : "Move the whole branch to Trash"}
            </option>
            {options.map((item) => (
              <option key={item.id} value={item.id}>
                Move to {item.name}
                {options.some((other) => other.id !== item.id && other.name === item.name)
                  ? " · " + item.id.slice(-8)
                  : ""}
              </option>
            ))}
          </select>
        </label>
      )}
      {destination ? (
        <p>
          Move nested work to <strong>{destination.name}</strong>.{" "}
          {destination.kind === "pbi"
            ? "Tasks will follow the new PBI’s plans without criterion links."
            : "Keep current assignments and history."}{" "}
          Only {impact.root.name} goes to Trash.
        </p>
      ) : (
        <Protection impact={impact} trash={trash} alternative={alternative} />
      )}
      {trash && !impact.blocked && impact.children.length > 0 && (
        <button
          className={actionButton({ tone: "secondary" })}
          onClick={alternative}
          disabled={busy}
        >
          Review archive
        </button>
      )}

      {hasLinkedTasks(impact) && (
        <p>
          Move linked tasks individually first if you want to keep them active and review their
          criterion links.
        </p>
      )}
    </>
  );
}

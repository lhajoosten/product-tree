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
import { Retiring, type RetirementAction } from "../lib/retirement";
import { WorkStatus } from "./WorkStatus";

type Context = { scope: MoveScope; selected: string[]; home: () => void };
export function RetirementProvider({
  children,
  enabled,
  tree,
  ...context
}: Context & { tree: TreeSnapshot; children: ReactNode; enabled: boolean }) {
  const [target, set] = useState<RetirementAction>();
  return (
    <Retiring value={enabled ? set : undefined}>
      <MoveProvider {...context.scope} tree={tree} enabled={enabled}>
        {children}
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
        {listing ? "Archive & trash" : "Archive feature"}
      </h2>
      {listing ? (
        <Recovery scope={scope} />
      ) : (
        <Preview {...props} target={target} action={action} />
      )}
      <button
        type="button"
        className={actionButton({ tone: "secondary", class: "ml-2" })}
        disabled={action.busy}
        onClick={close}
      >
        {listing ? "Close" : "Cancel"}
      </button>
      <DialogNotifications />
    </dialog>
  );
}
function Recovery({ scope }: { scope: MoveScope }) {
  const query = useRecovery(scope);
  if (query.isError)
    return (
      <button className={actionButton()} onClick={() => void query.refetch()}>
        Retry loading archive
      </button>
    );
  if (query.isPending) return <output>Loading archive…</output>;
  if (!query.data.length) return <p>No archived items.</p>;
  return (
    <ul className="divide-y divide-divider">
      {query.data.map((row) => (
        <li key={row.id} className="py-2">
          <strong>{row.root.name}</strong>
          <p className="text-muted">
            Archived {row.root.kind} · {row.count} nested {row.count === 1 ? "item" : "items"}
          </p>
        </li>
      ))}
    </ul>
  );
}
function ImpactList({ impact }: { impact: Impact }) {
  return (
    <>
      <p>
        <strong>{impact.root.name}</strong> and its {impact.children.length} nested{" "}
        {impact.children.length === 1 ? "item" : "items"} will leave active views and plans. All
        history and assignments are kept.
      </p>
      {impact.children.length > 0 && (
        <ul className="max-h-60 divide-y divide-divider overflow-auto rounded-lg bg-inset px-3">
          {impact.children.map((item) => (
            <li key={item.id} className="flex items-center justify-between gap-2 py-2">
              <span>{item.name}</span>
              {item.stage && <WorkStatus stage={item.stage} />}
            </li>
          ))}
        </ul>
      )}
      <p className="text-muted">Find this branch in Archive &amp; trash.</p>
    </>
  );
}
type PreviewProps = Context & {
  target: RetirementTarget;
  close: () => void;
  action: ReturnType<typeof useIdentityAction>;
};
function Preview({ scope, target, action, selected, home, close }: PreviewProps) {
  const query = useImpact(scope, target);
  const change = useRetire(scope);
  if (query.isError)
    return (
      <button className={actionButton()} onClick={() => void query.refetch()}>
        Retry loading impact
      </button>
    );
  if (query.isPending) return <output>Checking affected work…</output>;
  const impact = query.data;
  function confirm() {
    void action.run(async () => {
      const result = await change.run({ target, state: "archived", version: impact.version });
      if (result === skipped) return;
      if ([impact.root, ...impact.children].some((item) => selected.includes(item.id))) home();
      close();
    }, "Could not archive this branch. Reopen to review changes.");
  }
  return (
    <>
      <ImpactList impact={impact} />
      {action.feedback && <ActionFeedback feedback={action.feedback} />}
      <Button
        className={actionButton()}
        disabled={change.busy || action.busy || query.isFetching}
        loading={action.busy}
        onClick={confirm}
      >
        Archive
      </Button>
    </>
  );
}

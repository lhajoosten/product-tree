import { useAppQuery } from "@/core/query/query";
import { specification } from "../lib/specification-query";
import { ApiRequestError } from "@/api/failure";
import { useWorkOnline } from "../hooks/use-work-online";
import { BranchLookup } from "./BranchLookup";
import { PullRequestLookup } from "./PullRequestLookup";
import { Link } from "@tanstack/react-router";
import { actionButton } from "@/core/ui/controls";
import { useAppForm, useStore } from "@/core/form/use-app-form";
import { Button } from "@/core/ui/Button";
import { FormTextField } from "@/core/form/fields";
import { useState } from "react";
import type { Action, Execution, TreeSnapshot, WorkStatus } from "@/api/generated/types.gen";
import type { DraftPath } from "@/api/specification";
import { ActionFeedback } from "@/features/identity/components/controls";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";
import { useExecution } from "@/features/products/hooks/use-execution";
import { labels, stages } from "@/features/products/lib/execution";

type Props = {
  accountId: string;
  path: DraftPath;
  tree: TreeSnapshot;
  taskId?: string;
  editing?: boolean;
};

function Decision({
  work,
  busy,
  locked,
  save,
}: {
  work: WorkStatus;
  busy: boolean;
  locked: boolean;
  save: (action: Action, reason: string) => Promise<void>;
}) {
  const [choice, choose] = useState<Action>();
  const form = useAppForm({
    defaultValues: { note: "" },
    onSubmit: async ({ value }) => {
      if (!choice || busy || locked || !navigator.onLine || !work.actions.includes(choice)) return;
      const reason = value.note.trim();
      if (!required || reason) await save(choice, reason);
    },
  });
  const note = useStore(form.store, (state) => state.values.note);
  if (!work.actions.length)
    return (
      <p className="text-sm text-muted">
        No action available. Check your role, task status and start requirements.
      </p>
    );
  if (!choice || !work.actions.includes(choice))
    return (
      <div className="flex flex-wrap gap-2">
        {work.actions.map((action) => (
          <Button
            type="button"
            className={actionButton({ tone: "secondary" })}
            key={action}
            onClick={() => choose(action)}
          >
            {labels[action]}
          </Button>
        ))}
      </div>
    );
  const evidence = choice === "submit_non_code";
  const required = evidence || ["cancel", "request_changes", "restore", "reopen"].includes(choice);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <fieldset disabled={busy} className="grid gap-3">
        <form.Field name="note">
          {(field) => (
            <FormTextField
              field={field}
              label={
                evidence
                  ? "Non-code deliverable, revision and evidence"
                  : required
                    ? "Reason"
                    : "Note (optional)"
              }
              required={required}
              maxLength={1000}
              disabled={busy}
            />
          )}
        </form.Field>
        <div className="flex flex-wrap gap-2">
          <Button className={actionButton()} loading={busy} disabled={required && !note.trim()}>
            {"Confirm · " + labels[choice]}
          </Button>
          <Button
            type="button"
            className={actionButton({ tone: "secondary" })}
            onClick={() => {
              form.reset();
              choose(undefined);
            }}
          >
            Back
          </Button>
        </div>
      </fieldset>
    </form>
  );
}

function Timeline({
  view,
  tree,
  compact,
}: {
  view: Execution;
  tree: TreeSnapshot;
  compact: boolean;
}) {
  const names = new Map(tree.tasks?.map((t) => [t.id, t.name]));
  return (
    <details className="text-sm">
      <summary className="min-h-6 cursor-pointer font-medium">
        {compact && "Execution " + view.version + " · "}History ({view.history.length})
      </summary>
      {!view.history.length && <p className="text-muted">No execution events yet.</p>}
      <ol aria-label="Execution history" className="mt-2 grid gap-2">
        {view.history.map((event) => (
          <li key={event.version} className="border-l-2 border-focus pl-3 wrap-anywhere">
            <strong>{event.task_id ? (names.get(event.task_id) ?? "Task") : "PBI"}</strong> ·{" "}
            {labels[event.action]} · {stages[event.previous]} → {stages[event.result]}
            {event.reason && <p>{event.reason}</p>}
            <p className="text-xs text-muted">
              Revision {event.spec_revision} ·{" "}
              {event.policy_revision != null && "Policy " + event.policy_revision + " · "}
              {new Date(event.occurred_at).toLocaleString()} · {event.actor_id}
            </p>
          </li>
        ))}
      </ol>
    </details>
  );
}

function StartRequirements({
  view,
  path,
  taskId,
}: {
  view: Execution;
  path: DraftPath;
  taskId?: string;
}) {
  const needs: string[] = [];
  if (taskId && view.parent.stage === "draft") needs.push("ready PBI");
  if (view.missing_for_start?.includes("criteria")) needs.push("acceptance criteria");
  if (view.missing_for_start?.includes("estimate")) needs.push("estimate");
  if (!needs.length || view.parent.stage === "cancelled") return null;
  return (
    <p className="text-muted">
      Before starting · {needs.join(" · ")}.{" "}
      <Link
        from="/workspaces/$workspaceId/products/$productId"
        hash={"product/pbi/" + path.pbi_id}
        search={({ sprint, planning, board }) => ({ sprint, planning, board })}
        className="font-semibold text-link hover:underline"
      >
        View PBI requirements
      </Link>
    </p>
  );
}

function CheckStatus({
  work,
  view,
  compact,
}: {
  work: WorkStatus;
  view: Execution;
  compact: boolean;
}) {
  if (work.stage === "implemented")
    return <p>Implementation is complete. Test acceptance still needs verified evidence.</p>;
  const latest = view.history.findLast((e) => e.task_id === work.task_id);
  if (compact && work.stage === "in_progress" && latest?.action === "request_changes")
    return (
      <p className="wrap-anywhere">
        <strong>Changes requested · Revision {latest.spec_revision}</strong>
        <br />
        {latest.reason}
      </p>
    );
  if (work.stage !== "in_review") return null;
  if (latest?.action === "submit") return <p>Waiting for verified implementation checks.</p>;
  return latest?.action === "submit_non_code" ? (
    <p className="wrap-anywhere">
      Evidence · {latest.reason}
      {compact && <span className="metadata"> · Revision {latest.spec_revision}</span>}
    </p>
  ) : null;
}

function selectedWork(view: Execution, taskId?: string) {
  return taskId ? view.tasks.find((task) => task.task_id === taskId) : view.parent;
}

function actionHeading(work: WorkStatus, revision: number, compact?: boolean) {
  if (!compact)
    return (
      <>
        {stages[work.stage]}{" "}
        <span className="block text-xs font-normal text-muted">
          Actions use revision {revision}
        </span>
      </>
    );
  return work.actions.length ? "Next action" : null;
}

function taskProgress(view: Execution) {
  const count = view.tasks.filter((task) => task.stage !== "completed").length;
  if (!count) return "All required tasks are complete.";
  return count === 1 ? "One required task remains." : count + " required tasks remain.";
}

type ReviewedSpecification = {
  revision?: number;
  refreshing: boolean;
  reload: () => void;
};

function RepositoryLinks({
  accountId,
  path,
  taskId,
}: Pick<Props, "accountId" | "path" | "taskId">) {
  return (
    <>
      <BranchLookup accountId={accountId} path={path} taskId={taskId} />
      <PullRequestLookup accountId={accountId} path={path} taskId={taskId} />
    </>
  );
}

export function ExecutionActions({
  accountId,
  path,
  tree,
  taskId,
  compact,
  reviewed = compact,
  editing,
}: Props & {
  compact?: ReviewedSpecification & { editable: boolean };
  reviewed?: ReviewedSpecification;
}) {
  const { query, mutation } = useExecution(accountId, path);
  const action = useIdentityAction();
  const online = useWorkOnline();
  // The displayed specification owns loading, denial and retry.
  if (reviewed && reviewed.revision === undefined) return null;
  if (query.isError) {
    if (query.error instanceof ApiRequestError && query.error.status === 403)
      return <output>You don’t have access to execution history or actions.</output>;
    if (!online) return <output>Offline. Reconnect to load work.</output>;
    return (
      <Button className={actionButton({ tone: "secondary" })} onClick={() => void query.refetch()}>
        Could not load work. Retry
      </Button>
    );
  }
  const view = query.data;
  if (!view) return <output>Loading work…</output>;
  const work = selectedWork(view, taskId);
  if (!work) return <p>Task changed. Reload the product.</p>;

  const editable = compact?.editable ?? true;
  const stale = reviewed && reviewed.revision !== view.spec_revision;
  const busy = action.busy || mutation.busy || query.isFetching || Boolean(reviewed?.refreshing);
  const locked = !online || Boolean(editing || stale);
  const links = editable && (
    <fieldset className="min-w-0" disabled={locked || busy}>
      <RepositoryLinks
        key={[accountId, path.workspace_id, path.product_id, path.pbi_id, taskId].join("/")}
        accountId={accountId}
        path={path}
        taskId={taskId}
      />
    </fieldset>
  );
  return (
    <div className="mt-3 grid gap-2">
      {!online && <output>Offline. Reconnect before changing work.</output>}
      {stale && (
        <output className="text-sm text-warning">
          Work uses revision {view.spec_revision}. You’re viewing revision {reviewed.revision}.{" "}
          <button
            type="button"
            className="min-h-6 font-semibold text-link hover:underline"
            disabled={!online || busy || editing}
            onClick={() => {
              reviewed.reload();
              void query.refetch();
            }}
          >
            Refresh work
          </button>
        </output>
      )}
      {editable && (
        <p className="font-semibold empty:hidden">
          {actionHeading(work, view.spec_revision, Boolean(compact))}
        </p>
      )}
      <StartRequirements view={view} path={path} taskId={taskId} />
      <CheckStatus work={work} view={view} compact={Boolean(compact)} />
      {!taskId && view.tasks.length && !work.actions.length ? (
        <p>{taskProgress(view)}</p>
      ) : (
        editable && (
          <fieldset className="min-w-0" disabled={locked || busy}>
            {editing && (
              <p className="text-muted">Save or cancel your edits before changing status.</p>
            )}
            <Decision
              key={view.version + "/" + view.spec_revision}
              work={work}
              busy={busy}
              locked={locked}
              save={(choice, reason) =>
                action.run(async () => {
                  await mutation.run({
                    version: view.version,
                    spec_revision: view.spec_revision,
                    task_id: work.task_id,
                    action: choice,
                    reason: reason || null,
                  });
                }, "Could not update work. Review the current status before retrying.")
              }
            />
          </fieldset>
        )
      )}
      {action.feedback && <ActionFeedback feedback={action.feedback} />}
      {compact ? (
        <>
          <p className="metadata">
            Owner, agent claim, verification results and PBI approval are unavailable.
          </p>
          {editable && (
            <details>
              <summary className="min-h-6 cursor-pointer font-medium">
                Branches and pull requests
              </summary>
              {links}
            </details>
          )}
        </>
      ) : (
        links
      )}
      <Timeline view={view} tree={tree} compact={Boolean(compact)} />
    </div>
  );
}

function DetailActions(props: Props) {
  // DraftPanel owns the read. Observe the same cache entry without fetching on mount.
  const draft = useAppQuery({ ...specification(props.accountId, props.path), gcTime: 0 }, false);
  return (
    <ExecutionActions
      {...props}
      reviewed={{
        revision: draft.isSuccess ? draft.data.revision : undefined,
        refreshing: draft.isFetching,
        reload: () => void draft.refetch(),
      }}
    />
  );
}

export function ExecutionPanel({
  disclosure,
  initiallyOpen = false,
  ...props
}: Props & {
  initiallyOpen?: boolean;
  disclosure?: { open: boolean; toggle: () => void };
}) {
  const [local, setLocal] = useState(initiallyOpen);
  const { open, toggle } = disclosure ?? { open: local, toggle: () => setLocal(!local) };
  return (
    <div className="mt-3">
      <Button className={actionButton({ tone: "secondary" })} aria-expanded={open} onClick={toggle}>
        {open ? "Hide actions" : "Actions and history"}
      </Button>
      {open && (disclosure ? <ExecutionActions {...props} /> : <DetailActions {...props} />)}
    </div>
  );
}

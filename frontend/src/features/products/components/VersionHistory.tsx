import { useLayoutEffect, useRef, useState } from "react";
import type { DraftPath } from "@/api/specification";
import type { RevisionSummary, Specification } from "@/api/generated/types.gen";
import { Select } from "@/core/ui/Select";
import { actionButton } from "@/core/ui/controls";
import { Attribution } from "./Activity";
import { SpecificationSummary } from "./SpecificationSummary";
import { useVersions } from "../hooks/use-versions";
import { useVersion } from "../hooks/use-version";
import { useExecution } from "../hooks/use-execution";
import { labels } from "../lib/execution";

type Context = { accountId: string; path: DraftPath };
type Props = Context & { draft: Specification };

function Snapshot({ draft, accountId, path }: Props) {
  return (
    <>
      {" "}
      <section aria-label="Saved content" className="mt-4 border-t border-divider pt-4">
        <SpecificationSummary draft={draft} />
        <h3 className="mt-4 font-semibold">Tasks · {draft.tasks.length}</h3>
        {draft.tasks.map((task) => (
          <details key={task.id} className="mt-2 text-sm">
            <summary className="mb-2 cursor-pointer text-link">{task.name}</summary>
            <SpecificationSummary draft={draft} task={task} />
          </details>
        ))}
        <p className="mt-3 text-xs text-muted">Archived and trashed tasks are hidden.</p>
      </section>
      <Events accountId={accountId} path={path} draft={draft} />
    </>
  );
}

function ArchivedVersion({ accountId, path, revision }: Context & { revision: number }) {
  const result = useVersion(accountId, path, revision);
  if (result.isError)
    return (
      <button className="min-h-10 text-link" onClick={() => void result.refetch()}>
        Retry version
      </button>
    );
  if (result.isPending) return <output>Loading version…</output>;
  return <Snapshot accountId={accountId} path={path} draft={result.data} />;
}

function Events({ accountId, path, draft }: Props) {
  const { revision } = draft;
  const names = new Map(draft.tasks.map((t) => [t.id, t.name]));
  const { query } = useExecution(accountId, path);
  if (query.isError)
    return (
      <button className="min-h-10 text-link" onClick={() => void query.refetch()}>
        Retry execution history
      </button>
    );
  if (query.isPending) return <output>Loading execution history…</output>;
  const events = query.data.history.filter((event) => event.spec_revision === revision);
  return (
    <section aria-label="Execution decisions" className="mt-4 rounded-lg bg-surface p-3 text-sm">
      <h3 className="font-semibold">Execution · Revision {revision}</h3>
      {!events.length && <p className="mt-1 text-muted">No actions recorded on this revision.</p>}
      {events.map((event) => (
        <div key={event.version} className="mt-2">
          <strong>{labels[event.action]}</strong> ·{" "}
          {event.task_id ? (names.get(event.task_id) ?? "Task " + event.task_id) : "PBI"}
          {event.policy_revision != null && " · Policy " + event.policy_revision}
          {event.reason && <p className="whitespace-pre-wrap">{event.reason}</p>}
          <Attribution actor={event.actor_id} at={event.occurred_at} accountId={accountId} />
        </div>
      ))}
    </section>
  );
}

function VersionPicker({
  accountId,
  path,
  draft,
  entries,
}: Props & { entries: RevisionSummary[] }) {
  const [selected, setSelected] = useState(draft.revision);
  const saved = entries.find((v) => v.revision === selected);
  const revisions = Array.from(new Set([draft.revision, ...entries.map((v) => v.revision)])).sort(
    (a, b) => b - a,
  );
  const latest = revisions[0];
  return (
    <>
      <Select
        label="Specification revision"
        options={revisions.map((value) => ({
          value: String(value),
          label: "Revision " + value + (value === draft.revision ? " · On this page" : ""),
        }))}
        value={String(selected)}
        onValueChange={(value) => setSelected(Number(value))}
      />
      {saved?.actor_id && saved.saved_at && (
        <Attribution actor={saved.actor_id} at={saved.saved_at} accountId={accountId} />
      )}
      {latest > draft.revision && (
        <p role="alert">A newer version is available. Reload before editing.</p>
      )}
      {revisions.at(-1) !== 0 && revisions.length < latest ? (
        <p className="mt-2 text-sm text-muted">
          Earlier versions were not recorded and are unavailable.
        </p>
      ) : null}
      {saved ? (
        <ArchivedVersion path={path} accountId={accountId} revision={selected} />
      ) : (
        <Snapshot accountId={accountId} path={path} draft={draft} />
      )}
    </>
  );
}

function HistoryDialog({ close, ...props }: Props & { close: () => void }) {
  const index = useVersions(props.accountId, props.path);
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-label="Version history"
      onCancel={close}
      className="fixed inset-0 m-auto max-h-[90dvh] w-[min(36rem,92vw)] overflow-y-auto rounded-xl border border-divider bg-raised px-5 pb-5 wrap-anywhere text-foreground shadow-xl backdrop:bg-black/50"
    >
      <div className="sticky top-0 mb-4 flex items-center justify-between gap-2 border-b border-divider bg-raised py-3">
        <h2 className="section-title">Version history</h2>
        <button className={actionButton({ tone: "secondary" })} onClick={close}>
          Close
        </button>
      </div>
      {index.isError ? (
        <button className="text-link" onClick={() => void index.refetch()}>
          Retry version history
        </button>
      ) : index.isPending ? (
        <output>Loading version history…</output>
      ) : (
        <VersionPicker {...props} entries={index.data} />
      )}
    </dialog>
  );
}

export function VersionHistory(props: Props) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        className="min-h-9 text-sm font-semibold text-link hover:underline"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        Version history
      </button>
      {open && (
        <HistoryDialog
          {...props}
          close={() => {
            setOpen(false);
          }}
        />
      )}
    </>
  );
}

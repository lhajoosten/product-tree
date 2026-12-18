import type { DraftPath } from "@/api/specification";
import type { Execution, Specification } from "@/api/generated/types.gen";
import { useExecution } from "../hooks/use-execution";
import { labels } from "../lib/execution";

function revisionLabel(recorded: number, saved: number) {
  if (recorded === saved) return "Saved revision";
  return recorded < saved ? "Earlier revision" : "Newer revision";
}

function RecordedEvidence({ view, draft }: { view: Execution; draft: Specification }) {
  const { revision } = draft;
  const names = new Map(draft.tasks.map((task) => [task.id, task.name]));

  const last = view.history.at(-1);
  const records = view.history.filter(
    (event) => event.action === "submit_non_code" && event.reason,
  );
  return (
    <>
      <p>Execution · Revision {view.spec_revision}</p>
      {view.spec_revision !== revision && (
        <output>The specification has changed. Reload before acting.</output>
      )}
      {last && (
        <p>
          Latest event · Revision {last.spec_revision} · {labels[last.action]}
        </p>
      )}
      {records.length === 0 ? (
        <p className="text-muted">No non-code evidence recorded.</p>
      ) : (
        <ul className="mt-2 divide-y divide-divider">
          {records.map((event) => (
            <li className="py-2" key={event.version}>
              <p className="font-medium">
                <strong>
                  {event.task_id ? (names.get(event.task_id) ?? "Task " + event.task_id) : "PBI"}
                </strong>{" "}
                · {revisionLabel(event.spec_revision, revision)} · Revision {event.spec_revision}
                {event.policy_revision != null && " · Policy " + event.policy_revision}
              </p>
              <p className="mt-1 whitespace-pre-wrap wrap-anywhere">{event.reason}</p>
              <time className="text-xs text-muted" dateTime={event.occurred_at}>
                {new Date(event.occurred_at).toLocaleString()}
              </time>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2 text-muted">Criterion verification and PBI approval are unavailable.</p>
    </>
  );
}

export function DeliveryEvidence({
  accountId,
  path,
  draft,
}: {
  accountId: string;
  path: DraftPath;
  draft: Specification;
}) {
  const { query } = useExecution(accountId, path);
  return (
    <section
      aria-label="Delivery evidence"
      className="mt-6 space-y-1 border-t border-divider pt-4 text-sm"
    >
      <h3 className="mb-2 text-base font-semibold">Delivery evidence</h3>
      {query.isError ? (
        <button
          className="min-h-9 font-semibold text-link hover:underline"
          onClick={() => void query.refetch()}
        >
          Evidence unavailable. Retry
        </button>
      ) : query.data ? (
        <RecordedEvidence view={query.data} draft={draft} />
      ) : (
        <output>Loading evidence…</output>
      )}
    </section>
  );
}

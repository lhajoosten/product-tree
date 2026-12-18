import { useLayoutEffect, useRef, useState } from "react";
import type {
  PublicationEvent,
  WorkspaceSummary,
  ReleaseReview,
  ReleaseAcceptance,
} from "@/api/generated/types.gen";
import { confirmRelease, inspectRelease } from "@/api/tree";
import { useAppMutation, defineQuery, useAppQuery, productKey } from "@/core/query/query";
import { actionButton } from "@/core/ui/controls";
import { ActionFeedback } from "@/features/identity/components/controls";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";
import { useTreeWrite } from "../hooks/use-tree-write";

type Props = {
  id: string;
  accountId: string;
  workspace: WorkspaceSummary;
  productId: string;
  publication?: PublicationEvent[];
  accepted?: ReleaseAcceptance | null;
};
function Scope({ review }: { review: ReleaseReview }) {
  const { candidate } = review;
  return (
    <div className="my-3 space-y-2 text-sm wrap-anywhere">
      <strong>
        {candidate.release.name} · Policy revision {review.policy_revision}
      </strong>
      <p>{candidate.promise}</p>
      <p>
        {candidate.epics.length} epics · {candidate.features.length} features ·{" "}
        {candidate.items.length} PBIs
      </p>
      <ul className="divide-y divide-divider">
        {candidate.items.map((item) => (
          <li key={item.id} className="py-2">
            {item.name}
            <small className="block text-muted">
              Specification {item.revision} · Execution {item.execution_version}
            </small>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted">Evidence · {review.evidence_id}</p>
    </div>
  );
}
const labels = {
  awaiting: "Awaiting confirmation",
  failed: "Publication failed",
  confirmed: "Publication confirmed",
};
export function publicationLabel(events?: PublicationEvent[]) {
  const latest = events?.at(-1);
  return latest ? labels[latest.state] : "Publication unconfirmed";
}
function Publication({ events }: { events?: PublicationEvent[] }) {
  return (
    <section aria-label="Publication history" className="space-y-2 wrap-anywhere">
      <h3 className="font-medium">{publicationLabel(events)}</h3>
      {events?.length ? (
        <ol className="divide-y divide-divider">
          {events.map((event) => (
            <li className="py-2" key={event.event_id}>
              {labels[event.state]} · {event.source}
              <time className="block text-xs text-muted" dateTime={event.occurred_at}>
                {event.occurred_at}
              </time>
            </li>
          ))}
        </ol>
      ) : (
        <p>Provider confirmation is unavailable.</p>
      )}
      <p className="text-muted">Build, deployment and rollback evidence unavailable.</p>
    </section>
  );
}

export function Acceptance(props: Props) {
  const { accepted } = props;
  if (accepted)
    return (
      <div className="mt-3 space-y-2">
        <strong>Accepted · Scope locked</strong>
        <Publication events={props.publication} />
        <details>
          <summary className="cursor-pointer text-link">Approved scope</summary>
          <p className="wrap-anywhere">
            {accepted.accepted_at} · Owner {accepted.actor_id}
          </p>
          <Scope review={accepted} />
        </details>
      </div>
    );
  return <Review {...props} />;
}
function Review({ id, accountId, workspace, productId }: Props) {
  const path = { workspace_id: workspace.id, product_id: productId, release_id: id };
  const owner = workspace.role === "owner";
  const query = useAppQuery(
    defineQuery(
      [...productKey(accountId, workspace.id, productId), "acceptance", id],
      (signal) => inspectRelease(path, signal),
      0,
    ),
    owner,
  );
  const [review, setReview] = useState<ReleaseReview>();
  const action = useIdentityAction();
  const mutation = useAppMutation({
    ...useTreeWrite(accountId, workspace.id, productId),
    mutationFn: (body: ReleaseReview) => confirmRelease(path, body),
  });
  const busy = mutation.busy || action.busy;
  function save(body: ReleaseReview) {
    void action
      .run(async () => {
        await mutation.run(body);
        setReview(undefined);
      }, "Could not accept this release. Check the latest evidence and scope.")
      .finally(() => void query.refetch());
  }
  const decision = query.data?.review;
  return (
    <div className="mt-3">
      {owner && decision && !query.isError ? (
        <button
          disabled={query.isFetching}
          className={actionButton()}
          onClick={() => setReview(decision)}
          aria-haspopup="dialog"
        >
          Review acceptance
        </button>
      ) : (
        <>
          <p className="font-medium">Acceptance unavailable</p>
          <p className="mt-1 text-muted">
            {owner
              ? "Verified evidence and release decisions are unavailable."
              : "Only an Owner can authorize release acceptance."}{" "}
            Open a PBI to inspect its work and recorded evidence.
          </p>
          {query.isError && owner && (
            <button className="mt-2 text-link" onClick={() => void query.refetch()}>
              Retry verification
            </button>
          )}
        </>
      )}
      {owner && review && (
        <Confirmation review={review} busy={busy} save={save} close={() => setReview(undefined)}>
          {action.feedback && <ActionFeedback feedback={action.feedback} />}
        </Confirmation>
      )}
    </div>
  );
}
function Confirmation({
  review,
  busy,
  close,
  save,
  children,
}: {
  review: ReleaseReview;
  busy: boolean;
  close: () => void;
  save: (value: ReleaseReview) => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label="Accept release"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
      className="fixed inset-0 m-auto max-h-[90dvh] w-[min(32rem,92vw)] overflow-y-auto rounded-xl border border-divider bg-raised p-5 text-foreground shadow-xl backdrop:bg-black/50"
    >
      <h2 className="text-xl font-semibold">Accept release?</h2>
      <Scope review={review} />
      <p>Acceptance locks this scope. Publication requires separate confirmation.</p>
      {children}
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <button className={actionButton({ tone: "secondary" })} disabled={busy} onClick={close}>
          Cancel
        </button>
        <button className={actionButton()} disabled={busy} onClick={() => save(review)}>
          Accept release
        </button>
      </div>
    </dialog>
  );
}

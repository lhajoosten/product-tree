import { Button } from "@/core/ui/Button";
import { actionButton } from "@/core/ui/controls";
import { usePullRequestIntent, type IntentProps } from "../hooks/use-pull-request-intent";

type Model = ReturnType<typeof usePullRequestIntent>;

function DraftForm({ model }: { model: Model }) {
  const { branch, work, reference, restoring, storageBlocked } = model;
  if (restoring || storageBlocked || reference || !branch?.current_head || !work) return null;
  if (branch.current_head !== work.verified_head) return null;
  return (
    <form
      className="grid gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void model.run(model.saveProposal);
      }}
    >
      <p>
        Repository · {branch.owner}/{branch.repository} · {branch.ref} · {branch.current_head}
      </p>
      <p>
        Work · {work.pbi_name}
        {work.task_name ? ` / ${work.task_name}` : ""}
      </p>
      <label className="grid gap-1">
        Target base branch
        <input
          className="rounded border p-2"
          required
          maxLength={255}
          value={model.base}
          onChange={(event) => model.setBase(event.target.value)}
        />
      </label>
      <label className="grid gap-1">
        Relationship
        <select
          className="rounded border p-2"
          value={model.kind}
          onChange={(event) => {
            if (event.target.value === "implements" || event.target.value === "related")
              model.setKind(event.target.value);
          }}
        >
          <option value="implements">Implements</option>
          <option value="related">Related</option>
        </select>
      </label>
      <label className="grid gap-1">
        Pull request title
        <input
          className="rounded border p-2"
          required
          maxLength={256}
          value={model.title}
          onChange={(event) => model.setTitle(event.target.value)}
        />
      </label>
      <label className="grid gap-1">
        Pull request body
        <textarea
          className="rounded border p-2"
          maxLength={65536}
          value={model.body}
          onChange={(event) => model.setBody(event.target.value)}
        />
      </label>
      <p>
        Saving authorizes this exact proposal for later confirmation. It does not create a pull
        request.
      </p>
      <Button className={actionButton({ tone: "secondary" })} loading={model.busy}>
        Save proposal and preview
      </Button>
    </form>
  );
}

function UnconfirmedReference({ model }: { model: Model }) {
  const { reference, intent, unsavedDraft } = model;
  if (!reference || reference.sent || intent) return null;
  return (
    <div className="grid gap-2">
      <p>
        Saving the proposal was not confirmed. Refresh its status; saving a proposal does not create
        a pull request.
      </p>
      {unsavedDraft && (
        <Button
          type="button"
          className={actionButton({ tone: "secondary" })}
          disabled={model.busy}
          onClick={() => void model.run(() => model.saveDraft(unsavedDraft))}
        >
          Retry saving the same proposal
        </Button>
      )}
      <Button
        type="button"
        className={actionButton({ tone: "secondary" })}
        disabled={model.busy}
        onClick={model.forgetUnconfirmed}
      >
        Remove unconfirmed browser reference
      </Button>
    </div>
  );
}

function ProposalPreview({ model }: { model: Model }) {
  const { intent, branch } = model;
  if (!intent) return null;
  return (
    <div className="grid gap-1 wrap-anywhere">
      <p>
        Repository ID · {intent.repository_id}
        {branch?.repository_id === intent.repository_id
          ? ` (${branch.owner}/${branch.repository})`
          : ""}
      </p>
      <p>
        Source · {intent.head_ref} · {intent.head_sha}
      </p>
      <p>Target · {intent.base_ref}</p>
      <p>
        Work · {intent.pbi_id}
        {intent.task_id ? ` / ${intent.task_id}` : ""} ·{" "}
        {intent.kind === "implements" ? "Implements" : "Related"}
      </p>
      <p>Title · {intent.title}</p>
      <p className="whitespace-pre-wrap">Body · {intent.body || "(empty)"}</p>
      <p>Proposal · {intent.state}</p>
    </div>
  );
}

function canReview(model: Model): boolean {
  return (
    !!model.reference &&
    !model.reference.sent &&
    model.intent?.state === "pending" &&
    !model.operation
  );
}

function canConfirm(model: Model): boolean {
  return model.reviewed && model.creationAvailable && !model.reference?.sent && !model.operation;
}

function IntentActions({ model }: { model: Model }) {
  const { reference, operation, restoring, busy } = model;
  if (!reference || restoring) return null;
  return (
    <div className="flex flex-wrap gap-2">
      <Button
        type="button"
        className={actionButton({ tone: "secondary" })}
        disabled={busy}
        onClick={() => void model.run(() => model.refresh(reference.id))}
      >
        Refresh proposal status
      </Button>
      {canReview(model) && (
        <Button
          type="button"
          className={actionButton({ tone: "secondary" })}
          disabled={busy}
          onClick={() => void model.run(() => model.review(reference.id))}
        >
          Run fresh preflight
        </Button>
      )}
      {canConfirm(model) && (
        <Button
          type="button"
          className={actionButton({ tone: "secondary" })}
          disabled={busy}
          onClick={() => void model.run(model.confirmProposal)}
        >
          Confirm create pull request
        </Button>
      )}
      {(!operation || operation.state === "blocked") && (
        <Button
          type="button"
          className={actionButton({ tone: "secondary" })}
          disabled={busy}
          onClick={() => void model.run(model.discard)}
        >
          Cancel proposal
        </Button>
      )}
    </div>
  );
}

function OperationStatus({ model }: { model: Model }) {
  const { reference, operation } = model;
  return (
    <>
      {model.reviewed && (
        <output>Preflight ready. Check the exact proposal above before confirming.</output>
      )}
      {reference?.sent && !operation && (
        <output className="block">
          No operation is visible yet. The confirmation may still be in progress; do not submit it
          again. Refresh status or cancel the proposal.
        </output>
      )}
      {operation && (
        <output className="block">
          Operation · {operation.state}
          {operation.number ? ` · pull request #${operation.number}` : ""}
        </output>
      )}
      <OperationExplanation model={model} />
    </>
  );
}

function OperationExplanation({ model }: { model: Model }) {
  const { operation } = model;
  return (
    <>
      {operation?.state === "unknown" && (
        <p>The result is unknown. A matching pull request is not proof this request created it.</p>
      )}
      {operation?.state === "conflict" && (
        <p>The returned target or local association conflicted. No automatic link was made.</p>
      )}
      {operation?.state === "reconciled" && (
        <p>The selected pull request was linked. This does not establish who created it.</p>
      )}
    </>
  );
}

function ReconcileForm({ model }: { model: Model }) {
  const { reference, operation } = model;
  if (!reference || !operation) return null;
  if (operation.state !== "unknown" && operation.state !== "conflict") return null;
  return (
    <form
      className="grid gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void model.run(() => model.selectNumber(model.number));
      }}
    >
      <p>
        Choose an existing pull request explicitly. Its repository, source head and target base must
        match this proposal.
      </p>
      <label className="grid gap-1">
        Pull request number
        <input
          className="rounded border p-2"
          inputMode="numeric"
          pattern="[0-9]+"
          required
          value={model.number}
          onChange={(event) => model.setNumber(event.target.value)}
        />
      </label>
      <Button className={actionButton({ tone: "secondary" })} loading={model.busy}>
        Reconcile selected pull request
      </Button>
    </form>
  );
}

function CompletedAction({ model }: { model: Model }) {
  if (model.operation?.state !== "created" && model.operation?.state !== "reconciled") return null;
  return (
    <Button
      type="button"
      className={actionButton({ tone: "secondary" })}
      disabled={model.busy}
      onClick={model.finish}
    >
      Done
    </Button>
  );
}

export function PullRequestIntent(props: IntentProps) {
  const model = usePullRequestIntent(props);
  const { branch, work, reference } = model;
  const eligible = !!branch?.current_head && !!work && branch.current_head === work.verified_head;
  return (
    <section className="mt-3 grid gap-2 text-sm" aria-label="Create pull request from branch">
      <h4 className="font-semibold">Create a pull request from this branch</h4>
      {model.restoring && <output>Checking saved proposal…</output>}
      {!model.restoring && !reference && !eligible && (
        <p>Review a linked branch with its current head before preparing a proposal.</p>
      )}
      <DraftForm model={model} />
      {reference && <p>Proposal reference · {reference.id}</p>}
      <UnconfirmedReference model={model} />
      <ProposalPreview model={model} />
      <IntentActions model={model} />
      <OperationStatus model={model} />
      <ReconcileForm model={model} />
      <CompletedAction model={model} />
      {model.notice && <p role="alert">{model.notice}</p>}
    </section>
  );
}

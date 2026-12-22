import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import type {
  BranchView,
  IntentRequest,
  IntentStatus,
  IntentView,
  LinkedWork,
  OperationView,
} from "@/api/generated/types.gen";
import {
  cancelIntent,
  confirmIntent,
  createIntent,
  intentStatus,
  preflightIntent,
  reconcileIntent,
} from "@/api/pr-intent";
import type { DraftPath } from "@/api/specification";
import { ApiRequestError } from "@/api/failure";

const savedReference = z.object({ id: z.uuid(), sent: z.boolean() });
type SavedReference = z.infer<typeof savedReference>;
type Relationship = IntentRequest["kind"];

function failureMessage(error: unknown): string {
  if (error instanceof ApiRequestError && error.code === "pull_request_provider_unavailable") {
    return "GitHub provider is unavailable. Check repository access and refresh the proposal status.";
  }
  if (error instanceof ApiRequestError && error.code === "pull_request_operation_conflict") {
    return "The selected pull request could not be reconciled. Check the repository, head and base; no new link was confirmed.";
  }
  return "Could not complete this request. Check your role and repository access, then refresh status.";
}

function confirmationBlock(status: IntentStatus): string | null {
  if (status.intent.state !== "pending")
    return "The proposal changed. Review its current state before continuing.";
  if (!status.creation_available)
    return "GitHub creation is unavailable until a provider is configured.";
  if (status.operation) return "An operation already exists. Refresh its status.";
  return null;
}

function storageKey(accountId: string, path: DraftPath, taskId?: string) {
  return [
    "pr-intent",
    accountId,
    path.workspace_id,
    path.product_id,
    path.pbi_id,
    taskId ?? "pbi",
  ].join(":");
}

function readReference(key: string): SavedReference | null | undefined {
  try {
    const value = localStorage.getItem(key);
    if (!value) return null;
    const parsed = savedReference.safeParse(JSON.parse(value));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

function saveReference(key: string, reference: SavedReference): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(reference));
    return true;
  } catch {
    return false;
  }
}

export type IntentProps = {
  accountId: string;
  path: DraftPath;
  taskId?: string;
  branch?: BranchView;
  work?: LinkedWork;
};

export function usePullRequestIntent({ accountId, path, taskId, branch, work }: IntentProps) {
  const key = storageKey(accountId, path, taskId);
  const [initialReference] = useState(() => readReference(key));
  const [reference, setReference] = useState<SavedReference | null>(initialReference ?? null);
  const [intent, setIntent] = useState<IntentView | null>(null);
  const [unsavedDraft, setUnsavedDraft] = useState<IntentRequest | null>(null);
  const [operation, setOperation] = useState<OperationView | null>(null);
  const [reviewed, setReviewed] = useState(false);
  const [creationAvailable, setCreationAvailable] = useState(false);
  const [restoring, setRestoring] = useState(initialReference != null);
  const storageBlocked = initialReference === undefined;
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [notice, setNotice] = useState(
    storageBlocked
      ? "Cannot read the saved recovery reference. Creation is unavailable until browser storage is restored."
      : "",
  );
  const [base, setBase] = useState("");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [kind, setKind] = useState<Relationship>("implements");
  const [number, setNumber] = useState("");
  const currentPath = {
    workspace_id: path.workspace_id,
    product_id: path.product_id,
    pbi_id: path.pbi_id,
  };

  useEffect(() => {
    let active = true;
    if (!initialReference)
      return () => {
        active = false;
      };
    void intentStatus(
      { workspace_id: path.workspace_id, product_id: path.product_id, pbi_id: path.pbi_id },
      initialReference.id,
    )
      .then((result) => {
        if (!active) return;
        setIntent(result.intent);
        setOperation(result.operation);
        setCreationAvailable(result.creation_available);
      })
      .catch(() => {
        if (active)
          setNotice("Could not load the saved proposal. Check your access and refresh its status.");
      })
      .finally(() => {
        if (active) setRestoring(false);
      });
    return () => {
      active = false;
    };
  }, [initialReference, path.workspace_id, path.product_id, path.pbi_id]);

  async function run(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setNotice("");
    try {
      await action();
    } catch (error) {
      setNotice(failureMessage(error));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function refresh(id: string) {
    const result = await intentStatus(currentPath, id);
    setIntent(result.intent);
    setOperation(result.operation);
    setCreationAvailable(result.creation_available);
    setReviewed(false);
  }

  async function review(id: string) {
    const result = await preflightIntent(currentPath, id);
    const status = await intentStatus(currentPath, id);
    setIntent(status.intent);
    setOperation(status.operation);
    setCreationAvailable(status.creation_available);
    setReviewed(
      result.result === "ready" &&
        status.intent.state === "pending" &&
        status.creation_available &&
        !status.operation,
    );
    if (!status.creation_available) {
      setNotice("GitHub creation is unavailable until a provider is configured.");
    } else if (result.result !== "ready") {
      setNotice(`Preflight: ${result.result}. Review the branch and proposal again.`);
    } else if (status.intent.state !== "pending") {
      setNotice("The proposal changed. Review its current state before continuing.");
    }
  }

  async function saveProposal() {
    if (!branch?.current_head || !work || work.verified_head !== branch.current_head) return;
    const ref = { id: crypto.randomUUID(), sent: false };
    if (!saveReference(key, ref)) {
      setNotice("Cannot save a recovery reference in this browser. The proposal was not sent.");
      return;
    }
    setReference(ref);
    const proposal: IntentRequest = {
      id: ref.id,
      task_id: taskId ?? null,
      repository_id: branch.repository_id,
      head_ref: branch.ref,
      head_sha: branch.current_head,
      base_ref: base.trim(),
      title: title.trim(),
      body,
      kind,
      authorize: true,
    };
    setUnsavedDraft(proposal);
    await saveDraft(proposal);
  }

  async function saveDraft(proposal: IntentRequest) {
    const saved = await createIntent(currentPath, proposal);
    setIntent(saved);
    setUnsavedDraft(null);
    await review(proposal.id);
  }

  async function confirmProposal() {
    if (!reference || reference.sent) return;
    const checked = await preflightIntent(currentPath, reference.id);
    setIntent(checked.intent);
    if (checked.result !== "ready") {
      setReviewed(false);
      setNotice(`Preflight: ${checked.result}. Review the branch and proposal again.`);
      return;
    }
    const status = await intentStatus(currentPath, reference.id);
    setOperation(status.operation);
    setCreationAvailable(status.creation_available);
    const blocked = confirmationBlock(status);
    if (blocked) {
      setReviewed(false);
      setNotice(blocked);
      return;
    }
    const sent = { ...reference, sent: true };
    if (!saveReference(key, sent)) {
      setNotice("Cannot save a recovery reference in this browser. Confirmation was not sent.");
      return;
    }
    setReference(sent);
    setReviewed(false);
    try {
      setOperation(await confirmIntent(currentPath, reference.id));
    } catch (error) {
      if (error instanceof ApiRequestError && error.code === "pull_request_provider_unavailable") {
        setNotice(
          "GitHub provider is unavailable. The confirmation outcome may be unknown; refresh status before reconciliation.",
        );
      } else {
        setNotice(
          "Confirmation outcome is unknown. Do not submit again; refresh status or reconcile explicitly.",
        );
      }
    }
  }

  async function discard() {
    if (!reference) return;
    await cancelIntent(currentPath, reference.id);
    localStorage.removeItem(key);
    setReference(null);
    setIntent(null);
    setOperation(null);
    setReviewed(false);
    setNotice("Proposal canceled.");
  }

  async function selectNumber(value: string) {
    if (!reference) return;
    const selectedNumber = Number(value);
    if (!Number.isSafeInteger(selectedNumber) || selectedNumber < 1) return;
    setOperation(await reconcileIntent(currentPath, reference.id, selectedNumber));
  }

  function forgetUnconfirmed() {
    if (!reference || reference.sent) return;
    localStorage.removeItem(key);
    setReference(null);
    setUnsavedDraft(null);
    setNotice(
      `Browser reference removed. Proposal ${reference.id} may still exist; keep this reference if you need to cancel it.`,
    );
  }

  function finish() {
    localStorage.removeItem(key);
    setReference(null);
    setIntent(null);
    setOperation(null);
  }

  return {
    branch,
    work,
    reference,
    intent,
    unsavedDraft,
    operation,
    reviewed,
    creationAvailable,
    restoring,
    storageBlocked,
    busy,
    notice,
    base,
    setBase,
    title,
    setTitle,
    body,
    setBody,
    kind,
    setKind,
    number,
    setNumber,
    run,
    refresh,
    review,
    saveProposal,
    saveDraft,
    confirmProposal,
    discard,
    selectNumber,
    forgetUnconfirmed,
    finish,
  };
}

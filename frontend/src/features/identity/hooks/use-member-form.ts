import { skipped } from "../../../core/query/query";
import { useState } from "react";
import type { MemberSummary, WorkspaceSummary } from "../../../api/generated/types.gen";
import { zRole } from "../../../api/generated/zod.gen";
import { ApiRequestError } from "../../../api/failure";
import { useWorkspaceMembership } from "./use-workspace-membership";
import { useIdentityAction } from "./use-identity-action";
import type { IdentityFeedback } from "../lib/feedback";
import { useIdentityDraft } from "./use-identity-draft";

export type MemberFormOptions = {
  accountId: string;
  workspace: WorkspaceSummary;
  member: MemberSummary;
  draftKey: string;
  onClose: (feedback?: IdentityFeedback) => void;
};

function conflict(error: unknown): IdentityFeedback {
  if (!(error instanceof ApiRequestError)) throw error;
  const requestId = error.requestId;
  switch (error.code) {
    case "last_owner_required":
      return {
        kind: "error",
        requestId,
        message:
          "The workspace must keep an Owner. Assign another Owner before changing this access.",
      };
    case "identity_conflict":
    case "workspace_resource_not_found":
      return {
        kind: "error",
        requestId,
        message: "Membership changed. Review the refreshed list before trying again.",
      };
    default:
      throw error;
  }
}

export function useMemberForm({
  accountId,
  workspace,
  member,
  draftKey,
  onClose,
}: MemberFormOptions) {
  const mutation = useWorkspaceMembership(accountId, workspace.id);
  const action = useIdentityAction();
  const draft = useIdentityDraft(draftKey, member.role);
  const [removing, setRemoving] = useState(false);
  const role = zRole.parse(draft.value);
  const verify = action.feedback?.kind === "verify";
  function cancel() {
    if (action.busy) return;
    draft.clear();
    onClose();
  }
  async function submit() {
    let feedback: IdentityFeedback | undefined;
    try {
      if ((await mutation.run({ member, role: removing ? null : role })) === skipped) return false;
    } catch (error) {
      feedback = conflict(error);
    }
    draft.clear();
    onClose(feedback);
    return !feedback;
  }
  const blocked = mutation.busy || action.busy || verify;
  const canSave = !blocked && (removing || role !== member.role);
  function save() {
    if (!canSave) return;
    void action.run(
      submit,
      "Could not update this membership. Review the current access and try again.",
    );
  }
  return {
    action,
    draft,
    role,
    removing,
    verify,
    cancel,
    blocked,
    canSave,
    save,
    startRemoval: () => {
      draft.clear();
      setRemoving(true);
    },
  };
}

import { useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import type { MemberSummary, WorkspaceSummary } from "../api/generated/types.gen";
import { zRole } from "../api/generated/zod.gen";
import { ApiRequestError } from "../api/failure";
import { changeMember, removeMember } from "../api/identity";
import { useIdentityAction } from "./action";
import type { IdentityFeedback } from "./action";
import { ActionFeedback, buttonClass, inputClass, secondaryClass } from "./controls";
import { useIdentityDraft } from "./recovery";

type Props = {
  workspace: WorkspaceSummary;
  member: MemberSummary;
  duplicate: boolean;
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

function useMemberChange({ workspace, member, draftKey, onClose }: Props) {
  const router = useRouter();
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
    let feedback: IdentityFeedback;
    try {
      if (removing) await removeMember(workspace.id, member);
      else await changeMember(workspace.id, member, role);
      feedback = { kind: "notice", message: removing ? "Member removed." : "Role saved." };
    } catch (error) {
      feedback = conflict(error);
    }
    draft.clear();
    await router.invalidate({ sync: true });
    onClose(feedback);
  }
  const blocked = action.busy || verify;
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

const roles = { owner: "Owner", editor: "Editor", viewer: "Viewer" };

function Review({
  member,
  workspace,
  change,
}: {
  member: MemberSummary;
  workspace: WorkspaceSummary;
  change: ReturnType<typeof useMemberChange>;
}) {
  const { removing, role, action, draft, verify, blocked } = change;
  const warning = member.role === "owner" && (removing || role !== "owner");
  return (
    <>
      <p>Current role · {roles[member.role]}</p>
      {removing ? (
        <p>
          {member.name} will lose access to {workspace.name} and all its products.
        </p>
      ) : (
        <label className="block font-medium">
          Proposed role
          <select
            disabled={blocked}
            className={inputClass + " mt-2"}
            value={role}
            onChange={(event) => draft.set(event.currentTarget.value)}
          >
            <option value="viewer">Viewer</option>
            <option value="editor">Editor</option>
            <option value="owner">Owner</option>
          </select>
        </label>
      )}
      {warning && (
        <p className="rounded-lg bg-amber-50 p-3 text-amber-950">
          Outstanding invitations issued by {member.name} for {workspace.name} will stop working.
        </p>
      )}
      {action.feedback && (
        <ActionFeedback
          feedback={
            verify
              ? {
                  ...action.feedback,
                  message: removing
                    ? `Verify your passkey to continue removing ${member.name} from ${workspace.name}.`
                    : `Verify your passkey to continue changing ${member.name}’s role to ${roles[role]} in ${workspace.name}.`,
                }
              : action.feedback
          }
          busy={action.busy}
          verify={() => void action.verify()}
        />
      )}
    </>
  );
}

export function MemberDialog(props: Props) {
  const { workspace, member, duplicate } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const change = useMemberChange(props);
  const { action, removing, blocked, canSave, cancel, save } = change;
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  useEffect(() => {
    if (removing || action.feedback) cancelButton.current?.focus();
  }, [removing, action.feedback]);
  return (
    <dialog
      ref={dialog}
      aria-labelledby="manage-heading"
      onCancel={(event) => {
        event.preventDefault();
        cancel();
      }}
      className="m-auto w-[calc(100%-28px)] max-w-md space-y-4 rounded-2xl bg-white p-5 text-sm wrap-anywhere text-[#112d36] shadow-xl backdrop:bg-[#162f28]/35 sm:p-7"
    >
      <h2 id="manage-heading" className="text-xl font-semibold">
        {removing ? "Remove" : "Manage"} {member.name}
      </h2>
      {duplicate && <p className="text-xs">{member.id}</p>}
      <p>
        Workspace · <strong>{workspace.name}</strong>
      </p>
      <Review member={member} workspace={workspace} change={change} />
      <div className="flex flex-wrap justify-end gap-2">
        {!removing && (
          <button
            type="button"
            disabled={blocked}
            onClick={change.startRemoval}
            className="mr-auto min-h-10 max-sm:basis-full text-left font-semibold text-red-800 hover:underline"
          >
            Remove member
          </button>
        )}
        <button
          type="button"
          disabled={action.busy}
          ref={cancelButton}
          onClick={cancel}
          className={secondaryClass}
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={!canSave}
          onClick={save}
          className={
            removing
              ? "rounded-md bg-red-800 px-3 py-2 font-semibold text-white disabled:opacity-60"
              : buttonClass
          }
        >
          {removing ? "Confirm removal" : "Save role"}
        </button>
      </div>
    </dialog>
  );
}

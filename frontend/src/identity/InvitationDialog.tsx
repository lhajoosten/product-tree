import { useRouter } from "@tanstack/react-router";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { Role, WorkspaceSummary } from "../api/generated/types.gen";
import { zRole } from "../api/generated/zod.gen";
import { ApiRequestError } from "../api/failure";
import { getSession, issueInvitation } from "../api/identity";
import { PasskeyIcon } from "./SignIn";
import { InvitationResult } from "./InvitationResult";
import { useIdentityAction } from "./action";
import {
  ActionFeedback,
  buttonClass,
  inputClass,
  RequestReference,
  secondaryClass,
} from "./controls";
import { useIdentityDraft, useIdentityRecovery } from "./recovery";

type Props = { workspace: WorkspaceSummary; accountId: string; onClose: () => void };
const roles = { viewer: "Viewer", editor: "Editor", owner: "Owner" };
const permissions = {
  viewer: "Can read products and their trees.",
  editor: "Can read, create and edit products and rename the workspace.",
  owner: "Can edit products, rename the workspace, manage members and invite people.",
};

function useOwnerCheck({ workspace, accountId }: Props, busy: boolean) {
  const router = useRouter();
  const recovery = useIdentityRecovery();
  async function check() {
    const session = await getSession();
    if (
      session?.account.id === accountId &&
      session.workspaces.some((item) => item.id === workspace.id && item.role === "owner")
    )
      return true;
    if (!session) recovery?.expire();
    await router.invalidate({ sync: true });
    return false;
  }
  const refresh = useEffectEvent(async () => {
    if (busy || document.hidden) return;
    try {
      await check();
    } catch (error) {
      // Delegate failed session reads to the route's retry and error boundary.
      if (!(error instanceof ApiRequestError)) throw error;
      await router.invalidate({ sync: true });
    }
  });
  useEffect(() => {
    // Returning to a tab rechecks access without polling and extending idle sessions.
    function onReturn() {
      void refresh();
    }
    window.addEventListener("focus", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      window.removeEventListener("focus", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, []);
  return check;
}

function InvitationReview({
  workspace,
  role,
  change,
  action,
  submit,
  close,
}: {
  workspace: string;
  role: Role;
  change: (role: Role) => void;
  action: ReturnType<typeof useIdentityAction>;
  submit: () => void;
  close: () => void;
}) {
  const { feedback, busy, verify } = action;
  if (feedback?.kind === "verify")
    return (
      <>
        <p>
          Verify your passkey to continue creating {role === "viewer" ? "a" : "an"}{" "}
          <strong>{roles[role]}</strong> invitation for <strong>{workspace}</strong>.
        </p>
        <p className="rounded-lg bg-[#f0f5f0] p-3">
          You’ll review the invitation before creating the code.
        </p>
        <RequestReference requestId={feedback.requestId} />
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={secondaryClass} onClick={close}>
            Cancel
          </button>
          <button
            type="button"
            className={buttonClass + " flex items-center gap-2"}
            disabled={busy}
            onClick={() => void verify()}
          >
            <PasskeyIcon />
            Verify with a passkey
          </button>
        </div>
      </>
    );
  return (
    <>
      <p>
        Invite someone to <strong>{workspace}</strong> as {role === "viewer" ? "a" : "an"}{" "}
        <strong>{roles[role]}</strong>.
      </p>
      <label className="block font-medium">
        Invitation role
        <select
          value={role}
          className={inputClass + " mt-2"}
          disabled={busy}
          onChange={(event) => change(zRole.parse(event.currentTarget.value))}
        >
          <option value="viewer">Viewer</option>
          <option value="editor">Editor</option>
          <option value="owner">Owner</option>
        </select>
      </label>
      <p className="rounded-lg bg-[#f0f5f0] p-3" aria-live="polite">
        {permissions[role]}
      </p>
      {feedback && <ActionFeedback feedback={feedback} />}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className={secondaryClass} disabled={busy} onClick={close}>
          Cancel
        </button>
        <button type="button" className={buttonClass} disabled={busy} onClick={submit}>
          Issue invitation
        </button>
      </div>
    </>
  );
}

export function InvitationDialog(props: Props) {
  const { workspace, onClose } = props;
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const draft = useIdentityDraft("invitation-role", "viewer");
  const role = zRole.parse(draft.value);
  const action = useIdentityAction();
  const check = useOwnerCheck(props, action.busy);
  const [issued, setIssued] = useState<{ workspace: string; role: string; token: string }>();
  const title = issued
    ? "Invitation ready"
    : action.feedback?.kind === "verify"
      ? "Confirm your identity"
      : "Invite member";

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  useEffect(() => {
    if (issued || action.feedback) heading.current?.focus();
  }, [issued, action.feedback]);
  // A fast Back then Forward can skip unmounting the Members view.
  const leave = useEffectEvent(() => dismiss());
  useEffect(() => {
    const unsubscribe = router.subscribe("onBeforeNavigate", (event) => {
      if (event.hrefChanged) leave();
    });
    window.addEventListener("pagehide", leave);
    return () => {
      unsubscribe();
      window.removeEventListener("pagehide", leave);
    };
  }, [router]);

  function close() {
    if (!action.busy) dismiss();
  }
  function dismiss() {
    draft.clear();
    dialog.current?.close();
    onClose();
  }
  function submit() {
    if (action.busy || issued) return;
    void action.run(async () => {
      const token = await issueInvitation(workspace.id, role);
      draft.clear();
      setIssued({ token, role: roles[role], workspace: workspace.name });
    }, "Could not issue the invitation. Try again.");
  }
  return (
    <dialog
      ref={dialog}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      aria-labelledby="invite-title"
      className="m-auto w-[calc(100%-28px)] max-w-[438px] space-y-4 rounded-2xl bg-white p-5 text-sm wrap-anywhere text-[#112d36] shadow-xl backdrop:bg-[#162f28]/35 sm:p-7"
    >
      <div className="flex items-center justify-between gap-2">
        <h2
          tabIndex={-1}
          ref={heading}
          id="invite-title"
          className="text-[22px] leading-tight font-semibold tracking-tight"
        >
          {title}
        </h2>
        <button
          type="button"
          aria-label="Close"
          disabled={action.busy}
          className="size-8 text-xl"
          onClick={close}
        >
          ×
        </button>
      </div>
      {issued ? (
        <InvitationResult {...issued} check={check} close={close} />
      ) : (
        <InvitationReview
          workspace={workspace.name}
          role={role}
          change={draft.set}
          action={action}
          submit={submit}
          close={close}
        />
      )}
    </dialog>
  );
}

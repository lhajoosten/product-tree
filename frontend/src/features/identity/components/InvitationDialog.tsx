import { PasswordAccess } from "./PasswordAccess";
import { actionButton } from "@/core/ui/controls";
import { PasskeyIcon } from "@/core/icons";
import { Button } from "@/core/ui/Button";
import { useRouter } from "@tanstack/react-router";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { Role, WorkspaceSummary } from "@/api/generated/types.gen";
import { Select } from "@/core/ui/Select";
import { roles, roleOptions } from "@/features/identity/lib/roles";
import { zRole } from "@/api/generated/zod.gen";
import { sendInvitation } from "@/api/invitations";
import { accountInput } from "./GrantCode";
import { issueInvitation } from "@/api/identity";
import { InvitationResult } from "./InvitationResult";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";
import { ActionFeedback, RequestReference } from "./controls";
import { useIdentityDraft } from "@/features/identity/hooks/use-identity-draft";
import { useInvitationOwnerCheck } from "@/features/identity/hooks/use-invitation-owner-check";

type InvitationProps = {
  emailEnabled: boolean;
  refresh: () => void;
  workspace: WorkspaceSummary;
  accountId: string;
  onClose: () => void;
};

const permissions = {
  viewer: "Can read products and their trees.",
  editor: "Can read, create and edit products and rename the workspace.",
  owner: "Can edit products, rename the workspace, manage members and invite people.",
};

function InvitationReview({
  workspace,
  role,
  email,
  setEmail,
  change,
  action,
  submit,
  close,
}: {
  workspace: string;
  role: Role;
  email: string | undefined;
  setEmail: (value: string) => void;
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
        <p className="rounded-lg bg-subtle p-3">
          You’ll review the invitation before{" "}
          {email === undefined ? "creating the code" : "sending it"}.
        </p>
        <RequestReference requestId={feedback.requestId} />
        <div className="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            className={actionButton({ tone: "secondary" })}
            disabled={busy}
            onClick={close}
          >
            Cancel
          </button>
          <Button
            loading={busy}
            type="button"
            className={actionButton({ className: "flex items-center gap-2" })}
            onClick={() => verify()}
          >
            <PasskeyIcon />
            Verify with a passkey
          </Button>
          <PasswordAccess
            disabled={busy}
            purpose="reauthenticate"
            complete={() => verify("password")}
          />
        </div>
      </>
    );
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <p>
        Invite someone to <strong>{workspace}</strong> as {role === "viewer" ? "a" : "an"}{" "}
        <strong>{roles[role]}</strong>.
      </p>
      {email !== undefined && (
        <label className="block font-medium">
          Email address
          <input
            required
            type="email"
            autoComplete="off"
            maxLength={254}
            className={accountInput()}
            disabled={busy}
            value={email}
            onChange={(event) => setEmail(event.currentTarget.value)}
          />
          <span className="mt-1 block text-xs font-normal text-muted">
            The private invitation link expires in one hour.
          </span>
        </label>
      )}
      <Select
        label="Invitation role"
        options={roleOptions}
        value={role}
        disabled={busy}
        onValueChange={change}
      />
      <p className="rounded-lg bg-subtle p-3" aria-live="polite">
        {permissions[role]}
      </p>
      {feedback && <ActionFeedback feedback={feedback} />}
      <div className="flex flex-wrap justify-end gap-2">
        <button
          type="button"
          className={actionButton({ tone: "secondary" })}
          disabled={busy}
          onClick={close}
        >
          Cancel
        </button>
        <Button loading={busy} type="submit" className={actionButton()}>
          {email === undefined ? "Issue invitation" : "Send invitation"}
        </Button>
      </div>
    </form>
  );
}

export function InvitationDialog(props: InvitationProps) {
  const { workspace, onClose } = props;
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const draft = useIdentityDraft("invitation-role", "viewer");
  const role = zRole.parse(draft.value);
  const action = useIdentityAction();
  const check = useInvitationOwnerCheck(workspace.id, props.accountId, action.busy);
  const [email, setEmail] = useState("");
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
      if (!(await check()) || !dialog.current?.open) return;
      if (props.emailEnabled) {
        await sendInvitation(workspace.id, email.trim(), role);
        props.refresh();
        dismiss();
        return;
      }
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
      className="m-auto w-[calc(100%-28px)] max-w-[438px] space-y-4 rounded-2xl border border-divider bg-raised p-5 text-sm wrap-anywhere text-foreground shadow-xl backdrop:bg-scrim sm:p-7"
    >
      <div className="flex items-center justify-between gap-2">
        <h2
          tabIndex={-1}
          ref={heading}
          id="invite-title"
          className="text-2xl font-semibold tracking-tight"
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
          email={props.emailEnabled ? email : undefined}
          setEmail={setEmail}
          change={draft.set}
          action={action}
          submit={submit}
          close={close}
        />
      )}
    </dialog>
  );
}

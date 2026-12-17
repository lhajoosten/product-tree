import { useState } from "react";
import { useDestination } from "../hooks/use-destination";
import type { AuthenticatorSetup, SetupStatus } from "@/api/generated/types.gen";
import {
  saveSetupName,
  acceptSetup,
  enrollPasskey,
  enrollAuthenticator,
  enrollPassword,
  sendSetupEmail,
  verifySetupEmail,
  resumeSetup,
} from "@/api/setup";
import { getSession } from "@/api/identity";
import { getProfileEmail } from "@/api/accounts";
import { PageHeading } from "@/core/components/PageHeading";
import { PasskeyIcon } from "@/core/icons";
import { Button } from "@/core/ui/Button";
import { actionButton } from "@/core/ui/controls";
import { useGrantCode } from "../hooks/use-grant-code";
import { useIdentityAction } from "../hooks/use-identity-action";
import { AccountLayout } from "./AccountLayout";
import { ActionFeedback } from "./controls";
import { GrantCode, accountInput } from "./GrantCode";
import { PasswordSetupFields, formValue } from "./PasswordFields";
import { SaveCodes } from "./SaveCodes";
import { SignInAction, passkeyButton } from "./SignIn";

type Step = { id: string; state: SetupStatus };
type ChangeStep = { update: (next: SetupStatus | null) => void };

function ChangeCode({ update, busy }: ChangeStep & { busy: boolean }) {
  return (
    <button
      type="button"
      disabled={busy}
      className="mt-6 text-sm text-link hover:underline"
      onClick={() => update(null)}
    >
      Use another setup code
    </button>
  );
}

function EmailStep({ id, state, update }: Step & ChangeStep) {
  const [email, setEmail] = useState(state.email ?? "");
  const [sent, setSent] = useState(state.phase === "code");
  const [value, setValue] = useState("");
  const code = useGrantCode(value, setValue, "verification code");
  const { run, busy, feedback } = useIdentityAction();
  function send() {
    void run(
      async () => {
        await sendSetupEmail(id, email.trim());
        code.change("");
        setSent(true);
      },
      "Could not send a code. Check your email address and setup code.",
      { success: "Verification code sent." },
    );
  }
  function verify() {
    void run(
      () =>
        code.submit(async (digits) => {
          await verifySetupEmail(id, digits);
          update(await resumeSetup());
        }),
      "Reload to check your setup progress.",
    );
  }
  return (
    <form
      className="space-y-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (sent) verify();
        else send();
      }}
    >
      {sent ? (
        <>
          <p className="text-sm text-muted wrap-anywhere">
            Enter the 8-digit code sent to <strong>{email}</strong>. It expires in 10 minutes or
            when setup expires.
          </p>
          <GrantCode code={code} disabled={busy} label="Verification code" />
        </>
      ) : (
        <label className="block text-sm font-medium">
          Email address
          <input
            type="email"
            autoComplete="email"
            required
            maxLength={254}
            className={accountInput()}
            disabled={busy}
            value={email}
            onChange={(event) => setEmail(event.currentTarget.value)}
          />
        </label>
      )}
      {feedback && <ActionFeedback feedback={feedback} />}
      <Button type="submit" className={passkeyButton()} loading={busy}>
        {sent ? "Verify email" : "Send verification code"}
      </Button>
      {sent && (
        <div className="flex justify-between text-sm font-medium text-link">
          <button type="button" disabled={busy} onClick={send}>
            Resend code
          </button>
          <button type="button" disabled={busy} onClick={() => setSent(false)}>
            Change email
          </button>
        </div>
      )}
      {!state.first_owner && <ChangeCode update={update} busy={busy} />}
    </form>
  );
}

function MethodStep({
  id,
  state,
  finish,
  update,
}: Step & ChangeStep & { finish: (codes: string[]) => void }) {
  const [setup, setSetup] = useState<AuthenticatorSetup>();
  const { run, busy, feedback } = useIdentityAction();
  function submit(form: HTMLFormElement, version: string) {
    const data = new FormData(form);
    void run(
      async () =>
        finish(
          await enrollPassword({
            id,
            setup_id: version,
            password: formValue(data, "password"),
            code: formValue(data, "code"),
          }),
        ),
      "Check the authenticator code. If it expired, restart authenticator setup.",
    );
  }
  return (
    <div className="space-y-4">
      {feedback && <ActionFeedback feedback={feedback} />}
      {setup && state.email ? (
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            submit(event.currentTarget, setup.setup_id);
          }}
        >
          <PasswordSetupFields email={state.email} secret={setup.secret} />
          <Button type="submit" loading={busy} className={passkeyButton()}>
            Confirm and create account
          </Button>
          <Button
            type="button"
            disabled={busy}
            className={actionButton({ tone: "secondary", className: "w-full" })}
            onClick={() => setSetup(undefined)}
          >
            Back to sign-in methods
          </Button>
        </form>
      ) : (
        <>
          <p className="text-sm text-muted">
            Save a passkey{" "}
            {state.email && (
              <>
                for <strong>{state.email}</strong>{" "}
              </>
            )}
            on your device or in your password manager.
          </p>
          <Button
            type="button"
            className={passkeyButton()}
            loading={busy}
            onClick={() =>
              void run(
                async () => finish(await enrollPasskey(id)),
                "Could not create a passkey. Check your setup code and try again.",
              )
            }
          >
            <PasskeyIcon />
            Create passkey
          </Button>
          {state.password_enabled && (
            <Button
              type="button"
              disabled={busy}
              className={actionButton({ tone: "secondary", className: "w-full" })}
              onClick={() =>
                void run(
                  async () => setSetup(await enrollAuthenticator(id)),
                  "Could not start authenticator setup.",
                )
              }
            >
              Use a password and authenticator
            </Button>
          )}
        </>
      )}
      {!state.first_owner && <ChangeCode update={update} busy={busy} />}
    </div>
  );
}

function NameStep({ id, state, update }: Step & ChangeStep) {
  const { busy, run, feedback } = useIdentityAction();
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const workspace = state.first_owner ? formValue(data, "workspace_name").trim() : undefined;
        void run(async () => {
          await saveSetupName(id, formValue(data, "name").trim(), workspace);
          update(await resumeSetup());
        }, "Check the name or request a new invitation if this link expired.");
      }}
    >
      <p className="text-sm text-muted wrap-anywhere">
        {state.email && (
          <>
            Set up an account for <strong>{state.email}</strong>.{" "}
          </>
        )}
        {state.first_owner
          ? "You’ll own this workspace."
          : "You’ll join when you finish securing your account."}
      </p>
      <label className="block text-sm font-medium">
        Display name
        <input
          className={accountInput()}
          required
          maxLength={120}
          pattern=".*\S.*"
          name="name"
          disabled={busy}
          autoComplete="name"
        />
      </label>
      {state.first_owner && (
        <label className="block text-sm font-medium">
          Workspace name
          <input
            className={accountInput()}
            required
            maxLength={120}
            pattern=".*\S.*"
            name="workspace_name"
            disabled={busy}
            autoComplete="organization"
          />
        </label>
      )}
      {feedback && <ActionFeedback feedback={feedback} />}
      <Button type="submit" className={passkeyButton()} loading={busy}>
        Continue
      </Button>
      {!state.first_owner && <ChangeCode update={update} busy={busy} />}
    </form>
  );
}

function ExistingStep({ id, state, update }: Step & ChangeStep) {
  const [confirmed, setConfirmed] = useState<{ account: string; member: boolean } | "wrong">();
  const { run, busy, feedback } = useIdentityAction();
  const open = useDestination(state);
  async function checkAccount() {
    const session = await getSession();
    if (!session) throw new Error("Missing session");
    if (state.workspace_id) {
      const profile = await getProfileEmail(session.account.id, new AbortController().signal);
      if (profile.verified !== state.email) {
        setConfirmed("wrong");
        return;
      }
    }
    setConfirmed({
      account: session.account.id,
      member: session.workspaces.some((item) => item.id === state.workspace_id),
    });
  }
  function accept(account: string) {
    void run(async () => {
      try {
        await acceptSetup(id);
      } catch (error) {
        setConfirmed(undefined);
        throw error;
      }
      await open(account);
    }, "Sign in with the invited account and check the invitation.");
  }
  return (
    <div className="space-y-4">
      {feedback && <ActionFeedback feedback={feedback} />}
      {confirmed && confirmed !== "wrong" ? (
        <>
          <p className="text-sm text-muted wrap-anywhere">
            {confirmed.member
              ? "You already belong to this workspace. Your current role will stay the same."
              : "Accept this invitation as " + state.email + "?"}
          </p>
          <Button
            type="button"
            loading={busy}
            className={passkeyButton()}
            onClick={() => accept(confirmed.account)}
          >
            {confirmed.member ? "Open workspace" : "Accept invitation"}
          </Button>
        </>
      ) : (
        <>
          {confirmed === "wrong" && (
            <p role="alert" className="text-sm text-error">
              That account doesn’t match. Choose another account in your passkey or password
              manager.
            </p>
          )}
          <p className="text-sm text-muted wrap-anywhere">
            Sign in with the account verified for <strong>{state.email}</strong> to review
            membership.
          </p>
          <SignInAction onSignedIn={checkAccount} />
        </>
      )}
      <ChangeCode update={update} busy={busy} />
    </div>
  );
}

const headings = {
  existing: "Sign in to join",
  name: "Join your workspace",
  method: "Secure your account",
  code: "Verify your email",
  email: "Verify your email",
  legacy: "Set up your account",
};

function SetupHeading({ state }: { state: SetupStatus }) {
  const title =
    state.first_owner && state.phase === "name" ? "Name your workspace" : headings[state.phase];
  return (
    <>
      <PageHeading focus>{title}</PageHeading>
      <p className="my-5 text-[15px] text-muted wrap-anywhere">
        {state.first_owner && state.phase !== "method" ? (
          "First workspace · Owner"
        ) : (
          <>
            <strong>{state.workspace}</strong> · <span className="capitalize">{state.role}</span>
          </>
        )}
      </p>
    </>
  );
}

export function SecureSetup({ state, id, update }: Step & ChangeStep) {
  const open = useDestination(state);
  const [codes, setCodes] = useState<string[]>();
  if (codes)
    return (
      <AccountLayout>
        <PageHeading focus>Account ready</PageHeading>
        <p className="my-5 text-muted">Sign in with your new method to open your workspace.</p>
        {codes.length > 0 ? (
          <SaveCodes codes={codes} close={() => setCodes([])} />
        ) : (
          <SignInAction saved onSignedIn={() => open(id)} />
        )}
      </AccountLayout>
    );
  return (
    <AccountLayout>
      <SetupHeading state={state} key={state.phase} />
      {state.phase === "name" ? (
        <NameStep state={state} id={id} update={update} />
      ) : state.phase === "existing" ? (
        <ExistingStep update={update} state={state} id={id} />
      ) : state.phase === "method" ? (
        <MethodStep update={update} id={id} state={state} finish={setCodes} />
      ) : (
        <EmailStep id={id} state={state} update={update} />
      )}
    </AccountLayout>
  );
}

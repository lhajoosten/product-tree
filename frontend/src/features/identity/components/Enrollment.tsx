import { useAppForm, useStore } from "@/core/form/use-app-form";
import { zToken } from "@/api/generated/zod.gen";
import { beginSetup, resumeSetup } from "@/api/setup";
import type { SetupStatus } from "@/api/generated/types.gen";
import { SecureSetup } from "./SecureSetup";
import { Button } from "@/core/ui/Button";
import { Link } from "@tanstack/react-router";
import { useEffect, useId, useState } from "react";
import { PageHeading } from "@/core/components/PageHeading";
import { registerPasskey } from "@/api/identity";
import { AccountLayout } from "./AccountLayout";
import { accountInput, GrantCode } from "./GrantCode";
import { useGrantCode } from "@/features/identity/hooks/use-grant-code";
import { PasskeySaved } from "./PasskeySaved";
import { passkeyButton } from "./SignIn";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";
import { ActionFeedback } from "./controls";

export function Enrollment() {
  const [link, setLink] = useState(() => window.location.hash.slice(1));
  const setup = link.startsWith("setup=");
  const [opened, setOpened] = useState<SetupStatus | null>();
  const { busy, run, feedback } = useIdentityAction();
  useEffect(() => {
    if (link) window.history.replaceState(window.history.state, "", window.location.pathname);
  }, [link]);
  if (opened?.id) return <SecureSetup id={opened.id} state={opened} update={setOpened} />;
  if (!link || opened === null) return <CodeEntry skipResume={opened === null} />;
  return (
    <AccountLayout>
      <PageHeading>{setup ? "Set up Product Tree" : "Workspace invitation"}</PageHeading>
      <p className="my-5 text-muted">
        {setup
          ? "You’ll be the first workspace owner. Start here to verify your email, name your workspace and secure your account. Finish in this browser within one hour of link creation."
          : "Continue to see the workspace and role. You’ll decide whether to join."}
      </p>
      {feedback && <ActionFeedback feedback={feedback} />}
      <Button
        type="button"
        className={passkeyButton()}
        loading={busy}
        onClick={() =>
          void run(
            async () => {
              const next = await beginSetup({
                token: zToken.parse(setup ? link.slice("setup=".length) : link),
              });
              setLink("");
              setOpened(next);
            },
            setup
              ? "This setup link may be used or expired. Resume in the original browser at /enroll or ask the operator for a new link."
              : "This invitation may have expired or been replaced. Ask the workspace owner for a new link.",
          )
        }
      >
        {setup ? "Start setup" : "Review invitation"}
      </Button>
      <Link to="/" className="mt-5 block text-sm text-link">
        Back to sign in
      </Link>
    </AccountLayout>
  );
}

function CodeEntry({ skipResume }: { skipResume: boolean }) {
  const [state, update] = useState<SetupStatus | null | undefined>(skipResume ? null : undefined);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (skipResume) return undefined;
    const controller = new AbortController();
    void resumeSetup(controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) update(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setFailed(true);
          update(null);
        }
      });
    return () => controller.abort();
  }, [skipResume]);
  const [saved, setSaved] = useState(false);
  const [token, setToken] = useState("");
  const code = useGrantCode(token, setToken);
  const entry = useAppForm({ defaultValues: { name: "" }, onSubmit: submit });
  const name = useStore(entry.store, (form) => form.values.name);
  function submit(): Promise<void> {
    return run(
      () =>
        code.submit(async (grant) => {
          const next = await beginSetup({ token: grant, name: name.trim() });
          if (next.phase !== "legacy") {
            update(next);
            setToken("");
            return;
          }
          await registerPasskey({ purpose: "enrollment", token: grant, name: name.trim() });
          setToken("");
          setSaved(true);
        }),
      "Could not create a passkey. Try again with a supported browser.",
    );
  }

  const { busy, feedback, run } = useIdentityAction();
  const hint = useId();
  if (state === undefined)
    return (
      <AccountLayout>
        <output>Checking setup…</output>
      </AccountLayout>
    );
  if (state?.id) return <SecureSetup id={state.id} state={state} update={update} />;
  if (saved) return <PasskeySaved />;
  return (
    <AccountLayout>
      <Link to="/" className="mb-5 inline-block text-sm font-medium text-link hover:underline">
        ← Back to sign in
      </Link>
      <PageHeading>Set up your account</PageHeading>
      <p className="my-3 text-[15px] text-muted">
        Already have an account?{" "}
        <Link
          to="/"
          search={{ join: true }}
          className="inline-block font-semibold text-link hover:underline"
        >
          Sign in to join <span aria-hidden="true">→</span>
        </Link>
      </p>
      {failed && (
        <p role="alert">Couldn’t check your progress. Reload to resume or enter your code.</p>
      )}
      <form
        className="mt-6 space-y-5"
        autoComplete="off"
        onSubmit={(event) => {
          event.preventDefault();
          void entry.handleSubmit();
        }}
      >
        <GrantCode label="Invitation or setup code" code={code} disabled={busy} />
        <div>
          <label className="block text-sm font-medium">
            Display name
            <input
              name="name"
              value={name}
              onChange={(event) => entry.setFieldValue("name", event.currentTarget.value)}
              disabled={busy}
              className={accountInput()}
              required
              pattern=".*\S.*"
              maxLength={120}
              placeholder="Your name"
              aria-describedby={hint}
            />
          </label>
          <p id={hint} className="mt-1.5 text-[13px] text-muted">
            Your teammates will see this name.
          </p>
        </div>
        {feedback && <ActionFeedback feedback={feedback} />}
        <Button loading={busy} type="submit" className={passkeyButton({ className: "mt-7" })}>
          Continue
        </Button>
        <p className="-mt-2 text-center text-[13px] text-muted">
          You’ll need your email or a device that supports passkeys.
        </p>
      </form>
    </AccountLayout>
  );
}

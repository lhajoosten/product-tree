import { Link } from "@tanstack/react-router";
import { useId, useState } from "react";
import { PageHeading } from "../PageHeading";
import { registerPasskey } from "../api/identity";
import { AccountLayout } from "./AccountLayout";
import { accountInput, GrantCode, useGrantCode } from "./GrantCode";
import { PasskeyIcon, SignInAction, passkeyButtonClass } from "./SignIn";
import { useIdentityAction } from "./action";
import { ActionFeedback, field } from "./controls";

function Saved() {
  return (
    <AccountLayout>
      <div
        aria-hidden="true"
        className="mb-5 grid size-11 place-items-center rounded-full bg-[#e2f3eb] text-xl text-[#075e48]"
      >
        ✓
      </div>
      <PageHeading focus>Passkey saved</PageHeading>
      <p className="mt-3 mb-7 text-[15px] leading-relaxed text-slate-600">
        Sign in with the passkey you just created to open your workspace.
      </p>
      <SignInAction saved />
      <Link
        to="/recover"
        className="block py-2 text-center text-sm font-medium text-teal-900 hover:underline"
      >
        Can’t use your passkey?
      </Link>
    </AccountLayout>
  );
}

export function Enrollment() {
  const [saved, setSaved] = useState(false);
  const [token, setToken] = useState("");
  const code = useGrantCode(token, setToken);
  const { busy, feedback, run } = useIdentityAction();
  const hint = useId();
  if (saved) return <Saved />;
  return (
    <AccountLayout>
      <Link to="/" className="mb-5 inline-block text-sm font-medium text-teal-900 hover:underline">
        ← Back to sign in
      </Link>
      <PageHeading>Set up your account</PageHeading>
      <p className="my-3 text-[15px] text-slate-600">
        Already have a passkey?{" "}
        <Link
          to="/"
          search={{ join: true }}
          className="inline-block font-semibold text-teal-900 hover:underline"
        >
          Sign in to join <span aria-hidden="true">→</span>
        </Link>
      </p>
      <form
        className="mt-6 space-y-5"
        autoComplete="off"
        onSubmit={(event) => {
          const name = field(event, "name");
          void run(
            () =>
              code.submit(async (grant) => {
                await registerPasskey(grant, name);
                setToken("");
                setSaved(true);
              }),
            "Could not create a passkey. Try again with a supported browser.",
          );
        }}
      >
        <GrantCode label="Invitation or setup code" code={code} disabled={busy} />
        <div>
          <label className="block text-sm font-medium">
            Display name
            <input
              name="name"
              disabled={busy}
              className={accountInput}
              required
              pattern=".*\S.*"
              maxLength={120}
              placeholder="Your name"
              aria-describedby={hint}
            />
          </label>
          <p id={hint} className="mt-1.5 text-[13px] text-slate-600">
            Your teammates will see this name.
          </p>
        </div>
        {feedback && <ActionFeedback feedback={feedback} />}
        <button type="submit" className={passkeyButtonClass + " mt-7"} disabled={busy}>
          <PasskeyIcon />
          {busy ? "Waiting for passkey…" : "Create passkey"}
        </button>
        <p className="-mt-2 text-center text-[13px] text-slate-600">
          Your device will ask you to save a passkey.
        </p>
      </form>
    </AccountLayout>
  );
}

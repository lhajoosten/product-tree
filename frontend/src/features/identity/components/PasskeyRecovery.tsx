import { Button } from "../../../core/components/Button";
import { Link } from "@tanstack/react-router";
import { useId, useState } from "react";
import { PageHeading } from "../../../core/components/PageHeading";
import { registerPasskey } from "../../../api/identity";
import { AccountLayout } from "./AccountLayout";
import { GrantCode } from "./GrantCode";
import { useGrantCode } from "../hooks/use-grant-code";
import { PasskeySaved } from "./PasskeySaved";
import { PasskeyIcon, passkeyButtonClass } from "./SignIn";
import { useIdentityAction } from "../hooks/use-identity-action";
import { ActionFeedback } from "./controls";

export function PasskeyRecovery() {
  const warning = useId();
  const [replaced, setReplaced] = useState(false);
  const [token, setToken] = useState("");
  const code = useGrantCode(token, setToken, "token");
  const { busy, feedback, run } = useIdentityAction();

  if (replaced) return <PasskeySaved replacement />;

  return (
    <AccountLayout>
      <Link to="/" className="mb-5 inline-block text-sm font-medium text-teal-900 hover:underline">
        ← Back to sign in
      </Link>
      <PageHeading>Replace your passkey</PageHeading>
      <p className="mt-3 text-[15px] leading-relaxed text-slate-600">
        Contact the person who runs Product Tree for your team. They’ll verify your identity outside
        the app and send a single-use token.
      </p>
      <form
        aria-label="Passkey replacement"
        className="mt-5 space-y-5"
        autoComplete="off"
        onSubmit={(event) => {
          event.preventDefault();
          void run(
            () =>
              code.submit(async (grant) => {
                await registerPasskey({ purpose: "recovery", token: grant });
                setToken("");
                setReplaced(true);
              }),
            "Could not replace your passkey. Try again with a supported browser.",
          );
        }}
      >
        <GrantCode
          label="Recovery token"
          code={code}
          disabled={busy}
          hint="Expires 15 minutes after it’s issued."
        />
        <p
          id={warning}
          className="flex items-start gap-2 rounded-lg bg-[#f2f6f1] p-4 text-sm leading-5 text-slate-700"
        >
          <svg
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            viewBox="0 0 24 24"
          >
            <rect x="5" y="10" width="14" height="12" rx="1" />
            <path d="M7 10V7a5 5 0 0 1 10 0v3m-5 5v3" />
          </svg>
          Replacing your passkey disables all previous passkeys and signs you out on all devices.
        </p>
        {feedback && <ActionFeedback feedback={feedback} />}
        <Button
          loading={busy}
          type="submit"
          className={passkeyButtonClass + " mt-7"}
          aria-describedby={warning}
        >
          <PasskeyIcon />
          Create replacement passkey
        </Button>
      </form>
    </AccountLayout>
  );
}

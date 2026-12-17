import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { requestRecovery, redeemRecovery } from "@/api/identity";
import { PageHeading } from "@/core/components/PageHeading";
import { Button } from "@/core/ui/Button";
import { actionButton } from "@/core/ui/controls";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";
import { AccountLayout } from "./AccountLayout";
import { accountInput } from "./GrantCode";
import { formValue } from "./PasswordFields";
import { PasskeyRecovery } from "./PasskeyRecovery";
import { ActionFeedback } from "./controls";

function EmailRecovery({
  proof,
  authorize,
}: {
  proof: string;
  authorize: (grant: string) => void;
}) {
  const { busy, feedback, run } = useIdentityAction();
  const [sent, setSent] = useState(false);
  if (sent)
    return (
      <output className="block rounded-lg bg-subtle p-4">
        If this address has recovery codes, check your inbox for a link. It expires in 15 minutes.
      </output>
    );
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        void run(
          async () => {
            if (proof) authorize(await redeemRecovery(proof, formValue(data, "code")));
            else {
              await requestRecovery(formValue(data, "email"));
              setSent(true);
            }
          },
          proof
            ? "Check your code or request a new recovery link."
            : "Could not request a recovery link. Try again.",
        );
      }}
    >
      {proof ? (
        <>
          <p>
            Enter an unused recovery code. This uses one code and lets you create a replacement
            passkey. Your current sign-in methods keep working until you create it.
          </p>
          <label className="block font-medium">
            Recovery code
            <input
              name="code"
              type="password"
              autoComplete="off"
              maxLength={80}
              required
              className={accountInput()}
            />
          </label>
        </>
      ) : (
        <>
          <p>If you can’t sign in, use your verified email and one of your saved recovery codes.</p>
          <label className="block font-medium">
            Email address
            <input
              name="email"
              type="email"
              autoComplete="email"
              required
              className={accountInput()}
            />
          </label>
        </>
      )}
      {feedback && <ActionFeedback feedback={feedback} />}
      <Button type="submit" className={actionButton()} loading={busy}>
        {proof ? "Use recovery code" : "Send recovery link"}
      </Button>
    </form>
  );
}

export function GuidedRecovery() {
  const [proof, setProof] = useState(() => window.location.hash.slice(1));
  const [replacement, setReplacement] = useState<{ grant?: string }>();
  useEffect(() => {
    if (proof) window.history.replaceState(window.history.state, "", window.location.pathname);
  }, [proof]);
  if (replacement) return <PasskeyRecovery {...replacement} />;
  return (
    <AccountLayout>
      <div className="space-y-5 text-sm leading-relaxed">
        <PageHeading>Recover your account</PageHeading>
        <Link to="/" className="block font-medium text-link hover:underline">
          ← Back to sign in with another method or device
        </Link>
        <EmailRecovery
          key={proof ? "proof" : "request"}
          proof={proof}
          authorize={(grant) => {
            setProof("");
            setReplacement({ grant });
          }}
        />
        {proof && (
          <button
            type="button"
            className="font-medium text-link hover:underline"
            onClick={() => setProof("")}
          >
            Request a new link
          </button>
        )}
        <div className="space-y-3 border-t border-divider pt-5">
          <p>
            Lost access to your email or codes? Contact the person who runs Product Tree for your
            team. They’ll verify your identity separately.
          </p>
          <Button
            type="button"
            className={actionButton({ tone: "secondary" })}
            onClick={() => {
              setProof("");
              setReplacement({});
            }}
          >
            Use an operator token
          </Button>
        </div>
      </div>
    </AccountLayout>
  );
}

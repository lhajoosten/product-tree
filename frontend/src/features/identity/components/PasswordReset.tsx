import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { confirmReset, requestReset } from "@/api/password";
import { PageHeading } from "@/core/components/PageHeading";
import { Button } from "@/core/ui/Button";
import { actionButton } from "@/core/ui/controls";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";
import { AccountLayout } from "./AccountLayout";
import { AuthenticatorField, formValue, PasswordField } from "./PasswordFields";
import { accountInput } from "./GrantCode";

function RequestLink() {
  const [sent, setSent] = useState(false);
  const { run, busy, feedback } = useIdentityAction();
  if (sent)
    return (
      <output className="block">
        If this email has password sign-in enabled, you’ll receive a reset link. Check your inbox
        and spam folder. The link expires in 15 minutes.
      </output>
    );
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        const email = formValue(new FormData(event.currentTarget), "email");
        void run(async () => {
          await requestReset(email);
          setSent(true);
        }, "Could not request a reset link. Try again.");
      }}
    >
      <p>Enter your verified email. You’ll also need your authenticator app.</p>
      <label className="block font-medium">
        Email address
        <input name="email" type="email" autoComplete="email" required className={accountInput()} />
      </label>
      {feedback && (
        <p role="alert" className="text-error">
          {feedback.message}
        </p>
      )}
      <Button type="submit" className={actionButton()} loading={busy}>
        Send reset link
      </Button>
    </form>
  );
}

function ReplacePassword({ token, done }: { token: string; done: () => void }) {
  const { run, busy, feedback } = useIdentityAction();
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        void run(async () => {
          await confirmReset(token, formValue(data, "password"), formValue(data, "code"));
          done();
        }, "Check your authenticator code or request a new link.");
      }}
    >
      <p>
        Enter a new password and a fresh code from your existing authenticator. This signs you out
        on all devices.
      </p>
      <PasswordField create />
      <AuthenticatorField />
      {feedback && (
        <p role="alert" className="text-error">
          {feedback.message}
        </p>
      )}
      <Button type="submit" loading={busy} className={actionButton()}>
        Reset password
      </Button>
    </form>
  );
}

export function PasswordReset() {
  const [token, setToken] = useState(() => window.location.hash.slice(1));
  const [changed, setChanged] = useState(false);
  useEffect(() => {
    if (token) window.history.replaceState(window.history.state, "", window.location.pathname);
  }, [token]);
  return (
    <AccountLayout>
      <div className="space-y-5 text-sm">
        <Link to="/" className="inline-block font-medium text-link hover:underline">
          ← Back to sign in
        </Link>
        <PageHeading>{changed ? "Password changed" : "Reset your password"}</PageHeading>
        {changed ? (
          <output className="block">
            Sign in again with your new password and authenticator, or use a passkey.
          </output>
        ) : token ? (
          <ReplacePassword
            token={token}
            done={() => {
              setToken("");
              setChanged(true);
            }}
          />
        ) : (
          <RequestLink />
        )}
        {!changed && (
          <Link className="block font-medium text-link hover:underline" to="/recover">
            Lost your authenticator?
          </Link>
        )}
      </div>
    </AccountLayout>
  );
}

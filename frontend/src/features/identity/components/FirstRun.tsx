import { useState } from "react";
import type { Installation, SetupStatus } from "@/api/generated/types.gen";
import { startInstallation } from "@/api/setup";
import { PageHeading } from "@/core/components/PageHeading";
import { Button } from "@/core/ui/Button";
import { useIdentityAction } from "../hooks/use-identity-action";
import { AccountLayout } from "./AccountLayout";
import { ActionFeedback } from "./controls";
import { accountInput } from "./GrantCode";
import { SecureSetup } from "./SecureSetup";
import { passkeyButton } from "./SignIn";

type Props = { installation: Installation; pending: SetupStatus | null };

export function FirstRun({ installation, pending }: Props) {
  const [state, update] = useState(pending);
  const { busy, feedback, run } = useIdentityAction();
  if (state?.first_owner && state.id)
    return <SecureSetup id={state.id} state={state} update={update} />;

  const { mode, email } = installation;
  if (mode === "locked" || mode === "claimed") {
    return (
      <AccountLayout>
        <PageHeading>
          {mode === "locked" ? "Setup is locked" : "Setup has already started"}
        </PageHeading>
        <p className="my-5 text-muted">
          {mode === "locked"
            ? "Ask your deployment operator to configure an installation secret, then reload this page."
            : "Continue in the browser where you started. If you lost access, ask your deployment operator to restart setup."}
        </p>
      </AccountLayout>
    );
  }
  return (
    <AccountLayout>
      <PageHeading>Welcome to Product Tree</PageHeading>
      <p className="my-5 text-muted">
        Create your first workspace and become its owner.{" "}
        {email
          ? "You’ll verify your email and set up a sign-in method."
          : "You’ll secure your account with a passkey."}
      </p>
      <form
        className="space-y-5"
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const secret = data.get("secret");
          event.currentTarget.reset();
          void run(
            async () =>
              update(await startInstallation(typeof secret === "string" ? secret : undefined)),
            "Could not start setup. Check your installation secret or reload to resume.",
          );
        }}
      >
        {mode === "secret" && (
          <label className="block text-sm font-medium">
            Installation secret
            <input
              type="password"
              autoComplete="off"
              className={accountInput()}
              required
              maxLength={256}
              name="secret"
              disabled={busy}
            />
          </label>
        )}
        <p className="text-sm text-muted">
          Once you start, finish in this browser within one hour.
        </p>
        {feedback && <ActionFeedback feedback={feedback} />}
        <Button type="submit" className={passkeyButton()} loading={busy}>
          Start setup
        </Button>
      </form>
    </AccountLayout>
  );
}

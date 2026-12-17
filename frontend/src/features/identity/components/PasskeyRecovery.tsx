import { useAppForm } from "@/core/form/use-app-form";
import { Lock, PasskeyIcon } from "@/core/icons";
import { Button } from "@/core/ui/Button";
import { Link } from "@tanstack/react-router";
import { useId, useState } from "react";
import { PageHeading } from "@/core/components/PageHeading";
import { SaveCodes } from "./SaveCodes";
import { replacePasskey } from "@/api/identity";
import { AccountLayout } from "./AccountLayout";
import { GrantCode } from "./GrantCode";
import { useGrantCode } from "@/features/identity/hooks/use-grant-code";
import { PasskeySaved } from "./PasskeySaved";
import { passkeyButton } from "./SignIn";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";
import { ActionFeedback } from "./controls";

export function PasskeyRecovery({ grant }: { grant?: string }) {
  const warning = useId();
  const [codes, setCodes] = useState<string[]>();
  const [token, setToken] = useState("");
  const code = useGrantCode(token, setToken, "token");
  const entry = useAppForm({ defaultValues: {}, onSubmit: submit });
  async function replace(value: string) {
    setCodes(await replacePasskey(value));
    setToken("");
  }
  function submit(): Promise<void> {
    return run(async () => {
      if (grant) await replace(grant);
      else await code.submit(replace);
    }, "Could not replace your passkey. If your 15 minutes have passed, start recovery again.");
  }

  const { busy, feedback, run } = useIdentityAction();

  if (codes?.length) return <SaveCodes codes={codes} close={() => setCodes([])} />;
  if (codes) return <PasskeySaved replacement />;

  return (
    <AccountLayout>
      <Link to="/" className="mb-5 inline-block text-sm font-medium text-link hover:underline">
        ← Back to sign in
      </Link>
      <PageHeading focus>Replace your passkey</PageHeading>
      <p className="mt-3 text-[15px] leading-relaxed text-muted">
        {grant ? (
          "Create your new passkey within 15 minutes. If you cancel the device prompt, you can retry here."
        ) : (
          <>
            Contact the person who runs Product Tree for your team. They’ll verify your identity
            outside the app and send a single-use token.
          </>
        )}
      </p>
      <form
        aria-label="Passkey replacement"
        className="mt-5 space-y-5"
        autoComplete="off"
        onSubmit={(event) => {
          event.preventDefault();
          void entry.handleSubmit();
        }}
      >
        {!grant && (
          <GrantCode
            label="Recovery token"
            code={code}
            disabled={busy}
            hint="Expires 15 minutes after it’s issued."
          />
        )}
        <p
          id={warning}
          className="flex items-start gap-2 rounded-lg bg-subtle p-4 text-sm leading-5 text-muted"
        >
          <Lock aria-hidden="true" className="mt-0.5 size-4 shrink-0" strokeWidth="1.7" />
          Creating a new passkey disables all previous passkeys, removes your password and
          authenticator, replaces your recovery codes and signs you out on all devices. Your
          workspaces stay the same.
        </p>
        {feedback && <ActionFeedback feedback={feedback} />}
        <Button
          loading={busy}
          type="submit"
          className={passkeyButton({ className: "mt-7" })}
          aria-describedby={warning}
        >
          <PasskeyIcon />
          Create replacement passkey
        </Button>
      </form>
    </AccountLayout>
  );
}

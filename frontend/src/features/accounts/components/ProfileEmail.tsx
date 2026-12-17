import { useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { confirmEmail, requestEmail } from "@/api/accounts";
import { ApiRequestError } from "@/api/failure";
import type { EmailStatus } from "@/api/generated/types.gen";
import { Button } from "@/core/ui/Button";
import { actionButton } from "@/core/ui/controls";
import { ActionFeedback } from "@/features/identity/components/controls";
import { GrantCode, accountInput } from "@/features/identity/components/GrantCode";
import { useGrantCode } from "@/features/identity/hooks/use-grant-code";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";

export function ProfileEmail({ status }: { status: EmailStatus }) {
  const { account_id, verified, pending } = status;
  const [editing, setEditing] = useState(false);
  const [address, setAddress] = useState("");
  const [value, setValue] = useState("");
  const code = useGrantCode(value, setValue, "verification code");
  const { busy, feedback, run, verify } = useIdentityAction();
  const router = useRouter();

  function submit(destination?: string) {
    void run(
      async () => {
        try {
          if (destination) {
            await requestEmail(account_id, destination);
            code.change("");
            setEditing(false);
          } else {
            if (!(await code.submit((proof) => confirmEmail(account_id, proof)))) return false;
            code.change("");
          }
        } catch (error) {
          if (error instanceof ApiRequestError && error.code === "identity_conflict")
            await router.invalidate({ sync: true });
          throw error;
        }
        await router.invalidate({ sync: true });
        return true;
      },
      "Could not update your email. Try again.",
      { success: destination ? "Verification code sent." : "Email verified." },
    );
  }

  return (
    <section aria-label="Private email" className="space-y-4 border-t border-divider pt-5">
      <div className="space-y-1">
        <h2 className="font-semibold">Private email</h2>
        {verified && <p className="wrap-anywhere">Verified · {verified}</p>}
        <p className="text-sm text-muted">
          Used for account recovery. Hidden from workspace members.
        </p>
      </div>
      {editing ? (
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            submit(address.trim());
          }}
        >
          <label className="block text-sm font-medium">
            Email address
            <input
              type="email"
              autoComplete="email"
              required
              maxLength={254}
              className={accountInput()}
              value={address}
              disabled={busy}
              onChange={(event) => setAddress(event.currentTarget.value)}
            />
          </label>
          <div className="flex flex-wrap gap-3">
            <Button type="submit" disabled={busy} className={actionButton()}>
              Send code
            </Button>
            <Button
              type="button"
              disabled={busy}
              className={actionButton({ tone: "secondary" })}
              onClick={() => setEditing(false)}
            >
              Back
            </Button>
          </div>
        </form>
      ) : pending ? (
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <p className="text-sm wrap-anywhere">
            Check {pending} for an 8-digit code. It expires in 10 minutes.
            {verified && " Your current email stays active until you verify the new one."}
          </p>
          <GrantCode label="Verification code" code={code} disabled={busy} />
          <div className="flex flex-wrap gap-3">
            <Button disabled={busy} type="submit" className={actionButton()}>
              Verify email
            </Button>
            <Button
              disabled={busy}
              type="button"
              className={actionButton({ tone: "secondary" })}
              onClick={() => submit(pending)}
            >
              Resend code
            </Button>
            <Button
              disabled={busy}
              type="button"
              className={actionButton({ tone: "secondary" })}
              onClick={() => setEditing(true)}
            >
              Use another email
            </Button>
          </div>
        </form>
      ) : (
        <Button
          type="button"
          className={actionButton({ tone: "secondary" })}
          onClick={() => setEditing(true)}
        >
          {verified ? "Change email" : "Add email"}
        </Button>
      )}
      {feedback && <ActionFeedback feedback={feedback} busy={busy} verify={() => void verify()} />}
    </section>
  );
}

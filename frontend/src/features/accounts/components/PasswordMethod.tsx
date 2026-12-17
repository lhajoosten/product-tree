import { useRouter } from "@tanstack/react-router";
import { QRCodeSVG } from "qrcode.react";
import { useState, useRef, useEffect } from "react";
import type { PasswordStatus, AuthenticatorSetup } from "@/api/generated/types.gen";
import { startPassword, cancelPassword, confirmPassword, removePassword } from "@/api/password";
import { Button } from "@/core/ui/Button";
import { actionButton } from "@/core/ui/controls";
import { ActionFeedback } from "@/features/identity/components/controls";
import {
  formValue,
  AuthenticatorField,
  PasswordField,
} from "@/features/identity/components/PasswordFields";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";

function Setup({ email, secret }: { email: string; secret: string }) {
  const uri =
    "otpauth://totp/Product%20Tree:" +
    encodeURIComponent(email) +
    "?secret=" +
    secret +
    "&issuer=Product%20Tree";
  return (
    <>
      <input type="hidden" name="username" autoComplete="username" value={email} />
      <PasswordField create />
      <div className="space-y-2 text-sm">
        <h3 className="font-semibold">Connect your authenticator app</h3>
        <p>
          Scan this QR code for <strong className="wrap-anywhere">{email}</strong> and enter the
          code from your app within five minutes.
        </p>
        <QRCodeSVG value={uri} size={192} marginSize={4} title="Authenticator setup QR code" />
        <details>
          <summary className="cursor-pointer text-link">Enter a setup key manually</summary>
          <p className="my-2">Choose a time-based key in your app. Keep this key private.</p>
          <code className="break-all select-all">{secret}</code>
        </details>
      </div>
      <AuthenticatorField />
    </>
  );
}

export function PasswordMethod({
  status,
  hasPasskey,
}: {
  status: PasswordStatus;
  hasPasskey: boolean;
}) {
  const { account_id, email, version } = status;
  const [edit, setEdit] = useState<AuthenticatorSetup | "remove" | null>(null);
  const { busy, feedback, run, verify } = useIdentityAction();
  const router = useRouter();
  const root = useRef<HTMLElement>(null);
  const removing = edit === "remove";
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => {
    if (edit) root.current?.querySelector<HTMLElement>('input[type="password"],button')?.focus();
  }, [edit]);
  function submit(form: HTMLFormElement) {
    const data = new FormData(form);
    setDismissed(false);
    void run(
      async () => {
        if (removing && version) await removePassword(account_id, version);
        else if (edit && edit !== "remove")
          await confirmPassword(
            account_id,
            edit.setup_id,
            formValue(data, "password"),
            formValue(data, "code"),
          );
        else return false;
        setEdit(null);
        await router.invalidate({ sync: true });
        return true;
      },
      "Check the code or restart setup if it expired.",
      {
        success: removing
          ? "Password and authenticator removed."
          : "Password and authenticator saved.",
      },
    );
  }
  return (
    <section aria-labelledby="password-title" className="space-y-4" ref={root}>
      <div className="space-y-1">
        <h2 className="text-lg font-semibold" id="password-title">
          Password and authenticator
        </h2>
        <p className="text-sm text-muted">{methodDescription(status)}</p>
      </div>
      {feedback && !dismissed && (
        <ActionFeedback feedback={feedback} busy={busy} verify={() => void verify()} />
      )}
      {edit && email ? (
        <form
          className="space-y-4 rounded-lg border border-divider bg-inset p-4"
          onSubmit={(event) => {
            event.preventDefault();
            submit(event.currentTarget);
          }}
        >
          {removing ? (
            <p>Remove your password and authenticator? You’ll need a passkey to sign in.</p>
          ) : (
            <Setup email={email} secret={edit.secret} />
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              className={actionButton({ tone: "secondary" })}
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  if (edit !== "remove") await cancelPassword(account_id, edit.setup_id);
                  setEdit(null);
                  setDismissed(true);
                }, "Could not cancel setup. Try again.")
              }
            >
              Cancel
            </Button>
            <Button
              type="submit"
              className={actionButton({ tone: removing ? "danger" : "primary" })}
              loading={busy}
            >
              {removing ? "Confirm removal" : "Save sign-in method"}
            </Button>
          </div>
        </form>
      ) : (
        email && (
          <PasswordControls
            version={version}
            hasPasskey={hasPasskey}
            busy={busy}
            start={() => {
              setDismissed(false);
              void run(
                async () => setEdit(await startPassword(account_id, version)),
                "Could not start setup. Refresh and try again.",
              );
            }}
            remove={() => {
              setDismissed(true);
              setEdit("remove");
            }}
          />
        )
      )}
    </section>
  );
}

function methodDescription({ email, version }: PasswordStatus) {
  if (!email) return "Verify your email in My profile to set up this sign-in method.";
  return version
    ? "Enabled. You’ll need your password and a code from your authenticator app."
    : "Use your verified email, a password and a code from your authenticator app to sign in.";
}

function PasswordControls({
  version,
  hasPasskey,
  busy,
  start,
  remove,
}: {
  version: string | null;
  hasPasskey: boolean;
  busy: boolean;
  start: () => void;
  remove: () => void;
}) {
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          className={actionButton({ tone: "secondary" })}
          disabled={busy}
          onClick={start}
        >
          {version ? "Replace password and authenticator" : "Set up password and authenticator"}
        </Button>
        {version && hasPasskey && (
          <Button
            type="button"
            className={actionButton({ tone: "secondary", className: "text-error" })}
            disabled={busy}
            onClick={remove}
          >
            Remove
          </Button>
        )}
      </div>
      {version && !hasPasskey && (
        <p className="text-sm text-muted">Add a passkey before removing this sign-in method.</p>
      )}
    </>
  );
}

import { createPortal } from "react-dom";
import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  passwordEnabled,
  passwordStart,
  passwordVerify,
  passwordCancel,
  type Purpose,
} from "@/api/password";
import { defineQuery, useAppQuery } from "@/core/query/query";
import { Button } from "@/core/ui/Button";
import { actionButton } from "@/core/ui/controls";
import { accountInput } from "./GrantCode";
import { PasswordField, AuthenticatorField, formValue } from "./PasswordFields";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";

const capability = defineQuery(["password-enabled"], passwordEnabled, 60000);
type Props = { purpose: Purpose; complete: () => void; disabled?: boolean };

export function PasswordAccess({ disabled, purpose, complete }: Props) {
  const { data: enabled } = useAppQuery(capability);
  const [open, setOpen] = useState(false);
  if (!enabled) return null;
  return (
    <>
      <Button
        type="button"
        disabled={disabled}
        className={actionButton({
          tone: "secondary",
          className: "w-full",
        })}
        onClick={() => setOpen(true)}
      >
        Use email and password
      </Button>
      {open &&
        createPortal(
          <PasswordPrompt
            purpose={purpose}
            complete={() => {
              setOpen(false);
              complete();
            }}
            close={() => setOpen(false)}
          />,
          document.body,
        )}
    </>
  );
}

function PasswordPrompt({ purpose, complete, close }: Props & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [challenge, setChallenge] = useState<string>();
  const { busy, run, feedback } = useIdentityAction();
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  useEffect(() => {
    dialog.current
      ?.querySelector<HTMLInputElement>(challenge ? 'input[name="code"]' : 'input[name="email"]')
      ?.focus();
  }, [challenge]);
  function submit(form: HTMLFormElement) {
    const data = new FormData(form);
    void run(
      async () => {
        if (challenge) {
          await passwordVerify(purpose, challenge, formValue(data, "code"));
          complete();
        } else {
          setChallenge(
            await passwordStart(purpose, formValue(data, "email"), formValue(data, "password")),
          );
        }
      },
      challenge
        ? "Check your code or start again if it expired."
        : "Check your email and password and try again.",
    );
  }
  function cancel() {
    if (busy) return;
    if (!challenge) {
      close();
      return;
    }
    void run(async () => {
      await passwordCancel(challenge);
      close();
    }, "Could not cancel the challenge. Try again.");
  }
  return (
    <dialog
      ref={dialog}
      aria-labelledby="password-access"
      className="m-auto w-[calc(100%-28px)] max-w-md space-y-4 rounded-2xl bg-raised p-5 text-sm wrap-anywhere text-foreground shadow-xl backdrop:bg-scrim sm:p-7"
      onCancel={(e) => {
        e.preventDefault();
        cancel();
      }}
    >
      <h2 id="password-access" className="text-xl font-semibold">
        {challenge
          ? "Enter your authenticator code"
          : purpose === "sign_in"
            ? "Sign in with email"
            : "Verify your identity"}
      </h2>
      <form
        key={challenge ?? "password"}
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          submit(event.currentTarget);
        }}
      >
        {challenge ? (
          <AuthenticatorField />
        ) : (
          <>
            <label className="block font-medium">
              Email address
              <input
                name="email"
                type="email"
                autoComplete="username"
                required
                className={accountInput()}
              />
            </label>
            <PasswordField />
          </>
        )}
        {feedback && (
          <p role="alert" className="text-error">
            {feedback.message}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            type="button"
            className={actionButton({ tone: "secondary" })}
            disabled={busy}
            onClick={cancel}
          >
            Cancel
          </Button>
          <Button type="submit" className={actionButton()} loading={busy}>
            {challenge ? "Verify code" : "Continue"}
          </Button>
        </div>
      </form>
      {!challenge && (
        <Link
          to="/reset-password"
          className="mr-4 inline-block font-medium text-link hover:underline"
          onClick={close}
        >
          Forgot password?
        </Link>
      )}
      <Link
        to="/recover"
        className="inline-block font-medium text-link hover:underline"
        onClick={close}
      >
        Trouble signing in?
      </Link>
    </dialog>
  );
}

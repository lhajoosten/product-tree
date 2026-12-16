import { useAppForm, useStore } from "@/core/form/use-app-form";
import { PasskeyIcon } from "@/core/icons";
import { Button } from "@/core/ui/Button";
import { Link } from "@tanstack/react-router";
import { useId, useState } from "react";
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
  const [saved, setSaved] = useState(false);
  const [token, setToken] = useState("");
  const code = useGrantCode(token, setToken);
  const entry = useAppForm({ defaultValues: { name: "" }, onSubmit: submit });
  const name = useStore(entry.store, (state) => state.values.name);
  function submit(): Promise<void> {
    return run(
      () =>
        code.submit(async (grant) => {
          await registerPasskey({ purpose: "enrollment", token: grant, name: name.trim() });
          setToken("");
          setSaved(true);
        }),
      "Could not create a passkey. Try again with a supported browser.",
    );
  }

  const { busy, feedback, run } = useIdentityAction();
  const hint = useId();
  if (saved) return <PasskeySaved />;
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
          <p id={hint} className="mt-1.5 text-[13px] text-slate-600">
            Your teammates will see this name.
          </p>
        </div>
        {feedback && <ActionFeedback feedback={feedback} />}
        <Button loading={busy} type="submit" className={passkeyButton({ className: "mt-7" })}>
          <PasskeyIcon />
          Create passkey
        </Button>
        <p className="-mt-2 text-center text-[13px] text-slate-600">
          Your device will ask you to save a passkey.
        </p>
      </form>
    </AccountLayout>
  );
}

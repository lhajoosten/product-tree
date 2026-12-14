import { Link } from "@tanstack/react-router";
import { useId, useState } from "react";

import { PageHeading } from "../PageHeading";
import { registerPasskey } from "../api/identity";
import { useIdentityAction } from "./action";
import { ActionFeedback, buttonClass, inputClass, linkClass } from "./controls";

export function Enrollment({ recovery }: { recovery: boolean }) {
  const tokenId = useId();
  const nameId = useId();
  const [done, setDone] = useState(false);
  const { busy, feedback, run } = useIdentityAction();
  const heading = recovery ? "Replace a lost passkey" : "Set up your passkey";

  if (done) {
    return (
      <div className="space-y-4">
        <PageHeading>Passkey ready</PageHeading>
        <Link to="/" className={linkClass}>
          Continue to sign in
        </Link>
      </div>
    );
  }

  return (
    <div className="max-w-lg space-y-4">
      <PageHeading>{heading}</PageHeading>
      {recovery && (
        <p className="text-stone-700">
          Use the recovery token issued by your deployment operator. It expires after 15 minutes.
        </p>
      )}
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const token = data.get("token");
          const name = data.get("name");
          if (typeof token !== "string") return;
          void run(async () => {
            await registerPasskey(token.trim(), typeof name === "string" ? name.trim() : undefined);
            setDone(true);
          }, "Passkey setup failed. Check whether the code is valid and try again.");
        }}
      >
        {!recovery && (
          <label className="block text-sm" htmlFor={nameId}>
            Display name
            <input id={nameId} name="name" className={inputClass} required maxLength={120} />
          </label>
        )}
        <label className="block text-sm" htmlFor={tokenId}>
          {recovery ? "Recovery token" : "Enrollment or invitation code"}
          <input
            id={tokenId}
            name="token"
            className={inputClass}
            type="password"
            autoComplete="off"
            required
          />
        </label>
        {feedback && <ActionFeedback feedback={feedback} />}
        <button type="submit" className={buttonClass} disabled={busy}>
          {busy ? "Waiting for passkey…" : "Create passkey"}
        </button>
      </form>
    </div>
  );
}

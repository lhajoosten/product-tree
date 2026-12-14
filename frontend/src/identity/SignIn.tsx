import { Link, useRouter } from "@tanstack/react-router";

import { PageHeading } from "../PageHeading";
import { signInWithPasskey } from "../api/identity";
import { useIdentityAction } from "./action";
import { ActionFeedback, RequestReference, buttonClass, linkClass } from "./controls";
import { useIdentityRecovery } from "./recovery";

export function SignIn({ heading }: { heading: string }) {
  const router = useRouter();
  const { busy, feedback, run } = useIdentityAction();
  const recovery = useIdentityRecovery();

  return (
    <div className="max-w-lg space-y-4">
      <PageHeading>{heading}</PageHeading>
      <p className="text-stone-700">
        {recovery?.state.expired
          ? "Your session ended. Sign in again to continue."
          : "Sign in to open your workspaces."}
      </p>
      <RequestReference requestId={recovery?.state.requestId} />
      <button
        type="button"
        className={buttonClass}
        disabled={busy}
        onClick={() =>
          void run(async () => {
            await signInWithPasskey();
            await router.invalidate({ sync: true });
            recovery?.resume();
          }, "Could not sign in with that passkey. Use a supported browser and try again.")
        }
      >
        {busy ? "Signing in…" : "Sign in with a passkey"}
      </button>
      {feedback && <ActionFeedback feedback={feedback} />}
      <div className="flex flex-wrap gap-4 text-sm">
        <Link className={linkClass} to="/enroll">
          Use an enrollment or invitation code
        </Link>
        <Link className={linkClass} to="/recover">
          Replace a lost passkey
        </Link>
      </div>
    </div>
  );
}

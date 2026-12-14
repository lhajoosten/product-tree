import { Link, useRouter } from "@tanstack/react-router";

import { PageHeading } from "../PageHeading";
import { signInWithPasskey } from "../api/identity";
import { useIdentityAction } from "./action";
import { ActionError, buttonClass, linkClass } from "./controls";

export function SignIn({ heading }: { heading: string }) {
  const router = useRouter();
  const { busy, error, run } = useIdentityAction();

  return (
    <div className="max-w-lg space-y-4">
      <PageHeading>{heading}</PageHeading>
      <p className="text-stone-700">Sign in to open your workspaces.</p>
      <button
        type="button"
        className={buttonClass}
        disabled={busy}
        onClick={() =>
          void run(async () => {
            await signInWithPasskey();
            await router.invalidate();
          }, "Could not sign in with that passkey. Use a supported browser and try again.")
        }
      >
        {busy ? "Signing in…" : "Sign in with a passkey"}
      </button>
      {error && <ActionError message={error} />}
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

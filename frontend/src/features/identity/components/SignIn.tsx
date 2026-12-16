import { Button } from "../../../core/components/Button";
import { Link, useRouter } from "@tanstack/react-router";
import { PageHeading } from "../../../core/components/PageHeading";
import { signInWithPasskey } from "../../../api/identity";
import { AccountLayout } from "./AccountLayout";
import { useIdentityAction } from "../hooks/use-identity-action";
import { ActionFeedback, RequestReference } from "./controls";
import { useIdentityRecovery } from "../hooks/use-identity-recovery";

const links = [
  {
    to: "/enroll",
    label: "Use an invitation or setup code",
    icon: "M2 5h20v5a2 2 0 0 0 0 4v5H2v-5a2 2 0 0 0 0-4zM14 5v3m0 3v2m0 3v3",
  },
  {
    to: "/recover",
    label: "Can’t use your passkey?",
    icon: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M9 9a3 3 0 1 1 5 2l-2 2v1m0 3v1",
  },
] as const;

function SignInIntro({
  joining,
  expired,
  hasDraft,
}: {
  joining: boolean;
  expired: boolean;
  hasDraft: boolean;
}) {
  if (joining && !expired)
    return (
      <>
        <PageHeading>Sign in to join</PageHeading>
        <p className="mt-3 mb-7 text-[15px] leading-relaxed text-slate-600">
          Use your existing passkey. You’ll confirm your account and enter the invitation code next.
        </p>
      </>
    );
  return (
    <div>
      {expired && (
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          className="mb-5 size-11 rounded-full bg-[#e2f3eb] p-2.5 text-[#075e48]"
        >
          <circle cx="12" cy="12" r="9" />
          <path d="M12 6v6l5 3" />
        </svg>
      )}
      <PageHeading focus={expired} title={expired ? undefined : "Sign in to Product Tree"}>
        {expired ? "Sign in to continue" : "Sign in to Product Tree"}
      </PageHeading>
      <p className="mt-3 mb-7 text-[15px] leading-[1.55] text-slate-600">
        {hasDraft
          ? "Your session ended before you could save. Sign in with the same account to return to your draft."
          : expired
            ? "Your session ended. Sign in again to continue."
            : "Use a passkey saved on your device or in your password manager."}
      </p>
    </div>
  );
}

export const passkeyButtonClass =
  "flex min-h-[46px] w-full items-center justify-center gap-2 rounded-lg bg-[#075e48] px-3 text-[15px] font-semibold text-white shadow-sm hover:bg-[#064c3b] disabled:opacity-70";

export function PasskeyIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="size-5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
    >
      <circle cx="9" cy="7" r="4" />
      <path d="M13 14H8a6 6 0 0 0-6 6h11M18 14v7m0-3h3" />
      <circle cx="18" cy="11" r="3" />
    </svg>
  );
}

export function SignInAction({
  saved = false,
  onDiscard,
}: {
  saved?: boolean;
  onDiscard?: () => void;
}) {
  const router = useRouter();
  const recovery = useIdentityRecovery();
  const { busy, feedback, run } = useIdentityAction();
  return (
    <>
      <Button
        loading={busy}
        type="button"
        className={passkeyButtonClass}
        onClick={() =>
          void run(async () => {
            await signInWithPasskey();
            if (saved) await router.navigate({ to: "/", replace: true });
            else await router.invalidate({ sync: true });
            recovery?.resume();
          }, "Could not use a passkey. Open Product Tree over HTTPS in a browser that supports passkeys and try again.")
        }
      >
        <PasskeyIcon />
        Sign in with a passkey
      </Button>
      <output className="block mt-3 text-sm text-slate-600">
        {busy && "Follow the prompt on your device to confirm your passkey."}
      </output>
      {feedback && <ActionFeedback feedback={feedback} />}
      {onDiscard && (
        <button
          type="button"
          className="min-h-11 w-full text-sm font-medium text-teal-900 hover:underline"
          disabled={busy}
          onClick={onDiscard}
        >
          Discard draft and leave
        </button>
      )}
    </>
  );
}

export function SignIn({ joining = false }: { joining?: boolean }) {
  const router = useRouter();

  const recovery = useIdentityRecovery();
  const expired = recovery?.state.expired ?? false;
  const hasDraft = recovery !== null && expired && Object.keys(recovery.state.fields).length > 0;
  return (
    <AccountLayout illustrated={!expired}>
      <SignInIntro joining={joining} expired={expired} hasDraft={hasDraft} />
      <SignInAction
        onDiscard={
          hasDraft
            ? () => {
                recovery.clear();
                void router.navigate({ to: "/", replace: true });
              }
            : undefined
        }
      />
      <RequestReference requestId={recovery?.state.requestId} />
      {!expired && (
        <div className="mt-4 border-t border-[#d7e4dc] pt-3">
          {links
            .filter((link) => !joining || link.to !== "/enroll")
            .map(({ to, label, icon }) => (
              <Link
                key={to}
                to={to}
                className="flex min-h-11 items-center gap-3 text-sm font-medium hover:underline"
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  className="size-4.5 shrink-0"
                  fill="none"
                  stroke="#396a59"
                  strokeWidth="1.7"
                >
                  <path d={icon} />
                </svg>
                {label}
                <svg
                  aria-hidden="true"
                  viewBox="0 0 16 16"
                  className="ml-auto size-4 shrink-0"
                  fill="none"
                  stroke="#396a59"
                >
                  <path d="m6 4 4 4-4 4" />
                </svg>
              </Link>
            ))}
        </div>
      )}
    </AccountLayout>
  );
}

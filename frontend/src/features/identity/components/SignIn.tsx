import { PasswordAccess } from "./PasswordAccess";
import { tv } from "tailwind-variants";
import { ChevronRight, CircleHelp, Clock, PasskeyIcon, Ticket } from "@/core/icons";
import { Button } from "@/core/ui/Button";
import { Link, useRouter } from "@tanstack/react-router";
import { PageHeading } from "@/core/components/PageHeading";
import { signInWithPasskey } from "@/api/identity";
import { AccountLayout } from "./AccountLayout";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";
import { ActionFeedback, RequestReference } from "./controls";
import { useIdentityRecovery } from "@/features/identity/hooks/use-identity-recovery";

const links = [
  {
    to: "/enroll",
    label: "Use an invitation or setup code",
    icon: Ticket,
  },
  {
    to: "/recover",
    label: "Can’t use your passkey?",
    icon: CircleHelp,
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
        <p className="mt-3 mb-7 text-[15px] leading-relaxed text-muted">
          Sign in with your existing account. You’ll confirm your account and enter the invitation
          code next.
        </p>
      </>
    );
  return (
    <div>
      {expired && (
        <Clock
          aria-hidden="true"
          className="mb-5 size-11 rounded-full bg-badge p-2.5 text-selection-ink"
        />
      )}
      <PageHeading focus={expired} title={expired ? undefined : "Sign in"}>
        {expired ? "Sign in to continue" : "Sign in to Product Tree"}
      </PageHeading>
      <p className="mt-3 mb-7 text-[15px] leading-[1.55] text-muted">
        {hasDraft
          ? "Your session ended before you could save. Sign in with the same account to return to your draft."
          : expired
            ? "Your session ended. Sign in again to continue."
            : "Use a passkey saved on your device or in your password manager."}
      </p>
    </div>
  );
}

export const passkeyButton = tv({
  base: "flex min-h-[46px] w-full items-center justify-center gap-2 rounded-lg bg-brand px-3 text-[15px] font-semibold text-on-action shadow-sm hover:bg-brand-hover disabled:opacity-70",
});

export function SignInAction({
  saved = false,
  onSignedIn,
  onDiscard,
}: {
  saved?: boolean;
  onSignedIn?: () => Promise<void>;
  onDiscard?: () => void;
}) {
  const router = useRouter();
  const recovery = useIdentityRecovery();
  const { busy, feedback, run } = useIdentityAction();
  async function resume() {
    if (onSignedIn) {
      await onSignedIn();
      return;
    }
    if (saved) await router.navigate({ to: "/", replace: true });
    else await router.invalidate({ sync: true });
    recovery?.resume();
  }
  return (
    <>
      <Button
        loading={busy}
        type="button"
        className={passkeyButton()}
        onClick={() =>
          void run(async () => {
            await signInWithPasskey();
            await resume();
          }, "Could not use a passkey. Open Product Tree over HTTPS in a browser that supports passkeys and try again.")
        }
      >
        <PasskeyIcon />
        Sign in with a passkey
      </Button>
      <output className="block mt-3 text-sm text-muted">
        {busy && "Follow the prompt on your device to confirm your passkey."}
      </output>
      {feedback && <ActionFeedback feedback={feedback} />}
      <PasswordAccess
        purpose="sign_in"
        disabled={busy}
        complete={() => void run(resume, "Could not refresh the account. Reload this page.")}
      />
      {onDiscard && (
        <button
          type="button"
          className="min-h-11 w-full text-sm font-medium text-link hover:underline"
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
        <div className="mt-4 border-t border-divider pt-3">
          {links
            .filter((link) => !joining || link.to !== "/enroll")
            .map(({ to, label, icon: Icon }) => (
              <Link
                key={to}
                to={to}
                className="flex min-h-11 items-center gap-3 text-sm font-medium hover:underline"
              >
                <Icon
                  aria-hidden="true"
                  className="size-4.5 shrink-0 text-muted"
                  strokeWidth="1.7"
                />
                {label}
                <ChevronRight aria-hidden="true" className="ml-auto size-4 shrink-0 text-muted" />
              </Link>
            ))}
        </div>
      )}
    </AccountLayout>
  );
}

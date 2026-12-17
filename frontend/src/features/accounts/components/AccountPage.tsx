import { useRouter } from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";
import type { SessionSummary } from "@/api/generated/types.gen";
import { Page } from "@/core/components/App";
import { IdentityRecovery } from "@/features/identity/components/IdentityRecovery";
import { Navigation } from "@/features/identity/components/Navigation";
import { SignIn } from "@/features/identity/components/SignIn";

declare module "@tanstack/react-router" {
  interface HistoryState {
    fromAccountMenu?: boolean;
  }
}

export function AccountPage({
  session,
  path,
  children,
}: {
  session: SessionSummary | null;
  path: "/profile" | "/security";
  children: (onClose: () => void) => ReactNode;
}) {
  const router = useRouter();

  const signedIn = session !== null;
  useEffect(() => {
    if (!signedIn) return undefined;
    // Recheck the cookie after sign-out or account changes in another tab.
    function refresh() {
      if (!document.hidden) void router.invalidate({ sync: true });
    }
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [router, signedIn]);

  function leave() {
    const { location } = router.state;
    if (location.pathname !== path) return;
    if (location.state.fromAccountMenu && router.history.canGoBack()) router.history.back();
    else void router.navigate({ to: "/", replace: true });
  }

  return (
    <IdentityRecovery accountId={session?.account.id ?? null}>
      {session ? (
        <Page layout="picker" header={<Navigation session={session} />}>
          {children(leave)}
        </Page>
      ) : (
        <Page layout="account" brandOnly>
          <SignIn />
        </Page>
      )}
    </IdentityRecovery>
  );
}

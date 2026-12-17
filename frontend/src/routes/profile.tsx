import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useEffect } from "react";
import { Page } from "@/core/components/App";
import { Profile } from "@/features/accounts/components/Profile";
import { IdentityLoadError } from "@/features/identity/components/controls";
import { IdentityRecovery } from "@/features/identity/components/IdentityRecovery";
import { Navigation } from "@/features/identity/components/Navigation";
import { SignIn } from "@/features/identity/components/SignIn";
import { freshSession } from "@/features/identity/lib/session-query";

declare module "@tanstack/react-router" {
  interface HistoryState {
    fromAccountMenu?: boolean;
  }
}

function ProfilePage() {
  const session = Route.useLoaderData();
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
    if (location.pathname !== "/profile") return;
    if (location.state.fromAccountMenu && router.history.canGoBack()) router.history.back();
    else void router.navigate({ to: "/", replace: true });
  }

  return (
    <IdentityRecovery accountId={session?.account.id ?? null}>
      {session ? (
        <Page layout="picker" header={<Navigation session={session} />}>
          <Profile key={session.account.id} account={session.account} onClose={leave} />
        </Page>
      ) : (
        <Page layout="account" brandOnly>
          <SignIn />
        </Page>
      )}
    </IdentityRecovery>
  );
}

export const Route = createFileRoute("/profile")({
  loader: {
    handler: ({ context, abortController }) =>
      freshSession(context.queryClient, abortController.signal),
    staleReloadMode: "blocking",
  },
  component: ProfilePage,
  errorComponent: IdentityLoadError,
});

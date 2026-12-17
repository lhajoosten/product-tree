import { getProfileEmail } from "@/api/accounts";
import { createFileRoute } from "@tanstack/react-router";
import { AccountPage } from "@/features/accounts/components/AccountPage";
import { Profile } from "@/features/accounts/components/Profile";
import { IdentityLoadError } from "@/features/identity/components/controls";
import { freshSession } from "@/features/identity/lib/session-query";

function ProfilePage() {
  const { session, email } = Route.useLoaderData();
  return (
    <AccountPage session={session} path="/profile">
      {(leave) =>
        session &&
        email && (
          <Profile
            email={email}
            key={session.account.id}
            account={session.account}
            onClose={leave}
          />
        )
      }
    </AccountPage>
  );
}

export const Route = createFileRoute("/profile")({
  loader: {
    handler: async ({ context, abortController }) => {
      const session = await freshSession(context.queryClient, abortController.signal);
      return {
        session,
        email: session ? await getProfileEmail(session.account.id, abortController.signal) : null,
      };
    },
    staleReloadMode: "blocking",
  },
  component: ProfilePage,
  errorComponent: IdentityLoadError,
});

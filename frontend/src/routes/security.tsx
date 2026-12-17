import { getPasskeys } from "@/api/accounts";
import { createFileRoute } from "@tanstack/react-router";
import { AccountPage } from "@/features/accounts/components/AccountPage";
import { Security } from "@/features/accounts/components/Security";
import { IdentityLoadError } from "@/features/identity/components/controls";
import { freshSession } from "@/features/identity/lib/session-query";

function SecurityPage() {
  const { session, keys } = Route.useLoaderData();
  return (
    <AccountPage session={session} path="/security">
      {(leave) =>
        session && keys && <Security keys={keys} key={session.account.id} onClose={leave} />
      }
    </AccountPage>
  );
}

export const Route = createFileRoute("/security")({
  loader: {
    handler: async ({ context, abortController }) => {
      const session = await freshSession(context.queryClient, abortController.signal);
      return {
        session,
        keys: session ? await getPasskeys(session.account.id, abortController.signal) : null,
      };
    },
    staleReloadMode: "blocking",
  },
  component: SecurityPage,
  errorComponent: IdentityLoadError,
});

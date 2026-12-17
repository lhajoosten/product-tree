import { getPassword } from "@/api/password";
import { getSessions, getPasskeys } from "@/api/accounts";
import { createFileRoute } from "@tanstack/react-router";
import { AccountPage } from "@/features/accounts/components/AccountPage";
import { Security } from "@/features/accounts/components/Security";
import { IdentityLoadError } from "@/features/identity/components/controls";
import { freshSession } from "@/features/identity/lib/session-query";

function SecurityPage() {
  const { session, keys, devices, password } = Route.useLoaderData();
  return (
    <AccountPage session={session} path="/security">
      {(leave) =>
        session && (
          <Security
            password={password}
            keys={keys}
            devices={devices}
            key={devices.current.id}
            onClose={leave}
          />
        )
      }
    </AccountPage>
  );
}

export const Route = createFileRoute("/security")({
  loader: {
    handler: async ({ context, abortController }) => {
      const session = await freshSession(context.queryClient, abortController.signal);
      if (!session) return { session, keys: null, devices: null, password: null };
      const [keys, password, devices] = await Promise.all([
        getPasskeys(session.account.id, abortController.signal),
        getPassword(session.account.id, abortController.signal),
        getSessions(session.account.id, abortController.signal),
      ]);
      return { session, keys, devices, password };
    },
    staleReloadMode: "blocking",
  },
  component: SecurityPage,
  errorComponent: IdentityLoadError,
});

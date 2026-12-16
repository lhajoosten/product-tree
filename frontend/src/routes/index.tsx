import { createFileRoute } from "@tanstack/react-router";
import { Page } from "@/core/components/App";
import { freshSession } from "@/features/identity/lib/session-query";
import { SignIn } from "@/features/identity/components/SignIn";
import { Navigation } from "@/features/identity/components/Navigation";
import { WorkspaceList } from "@/features/identity/components/WorkspaceList";
import { IdentityLoadError } from "@/features/identity/components/controls";
import { IdentityRecovery } from "@/features/identity/components/IdentityRecovery";

function Home() {
  const { join } = Route.useSearch();
  const session = Route.useLoaderData();
  return (
    <IdentityRecovery accountId={session?.account.id ?? null}>
      {session ? (
        <Page layout="picker" header={<Navigation session={session} />}>
          <WorkspaceList key={session.account.id} session={session} joining={join === true} />
        </Page>
      ) : (
        <Page layout="account" brandOnly>
          <SignIn joining={join} />
        </Page>
      )}
    </IdentityRecovery>
  );
}

export const Route = createFileRoute("/")({
  validateSearch: (search): { join?: boolean } => (search.join === true ? { join: true } : {}),
  loaderDeps: ({ search }) => ({ join: search.join }),
  loader: {
    handler: ({ context, abortController }) =>
      freshSession(context.queryClient, abortController.signal),
    staleReloadMode: "blocking",
  },
  component: Home,
  errorComponent: IdentityLoadError,
});

import { createFileRoute } from "@tanstack/react-router";

import { Page } from "../App";
import { freshSession } from "../identity/sessionQuery";
import { SignIn } from "../identity/SignIn";
import { Navigation } from "../identity/Navigation";
import { WorkspaceList } from "../identity/WorkspaceList";
import { IdentityLoadError } from "../identity/controls";
import { IdentityRecovery } from "../identity/recovery";

function Home() {
  const { join } = Route.useSearch();
  const session = Route.useLoaderData();
  return (
    <IdentityRecovery accountId={session?.account.id ?? null}>
      {session ? (
        <Page header={<Navigation session={session} />}>
          <WorkspaceList key={session.account.id} session={session} joining={join === true} />
        </Page>
      ) : (
        <Page>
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

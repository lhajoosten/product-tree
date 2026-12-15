import { createFileRoute } from "@tanstack/react-router";

import { getSession } from "../api/identity";
import { SignIn } from "../identity/SignIn";
import { WorkspaceList } from "../identity/WorkspaceList";
import { IdentityLoadError } from "../identity/controls";
import { IdentityRecovery } from "../identity/recovery";

function Home() {
  const { join } = Route.useSearch();
  const session = Route.useLoaderData();
  return (
    <IdentityRecovery accountId={session?.account.id ?? null}>
      {session ? (
        <WorkspaceList key={session.account.id} session={session} joining={join === true} />
      ) : (
        <SignIn joining={join} />
      )}
    </IdentityRecovery>
  );
}

export const Route = createFileRoute("/")({
  validateSearch: (search): { join?: boolean } => (search.join === true ? { join: true } : {}),
  loaderDeps: ({ search }) => ({ join: search.join }),
  loader: ({ abortController }) => getSession(abortController.signal),
  component: Home,
  errorComponent: IdentityLoadError,
});

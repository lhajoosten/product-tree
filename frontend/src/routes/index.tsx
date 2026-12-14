import { createFileRoute } from "@tanstack/react-router";

import { getSession } from "../api/identity";
import { SignIn } from "../identity/SignIn";
import { WorkspaceList } from "../identity/WorkspaceList";
import { IdentityLoadError } from "../identity/controls";
import { IdentityRecovery } from "../identity/recovery";

function Home() {
  const session = Route.useLoaderData();
  return (
    <IdentityRecovery accountId={session?.account.id ?? null}>
      {session ? <WorkspaceList session={session} /> : <SignIn heading="Home" />}
    </IdentityRecovery>
  );
}

export const Route = createFileRoute("/")({
  loader: ({ abortController }) => getSession(abortController.signal),
  component: Home,
  errorComponent: IdentityLoadError,
});

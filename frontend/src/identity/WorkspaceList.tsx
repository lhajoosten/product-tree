import { Link, useRouter } from "@tanstack/react-router";

import { PageHeading } from "../PageHeading";
import { acceptInvitation, createWorkspace, logout } from "../api/identity";
import type { SessionSummary } from "../api/generated/types.gen";
import { useIdentityAction } from "./action";
import { ActionError, buttonClass, field, inputClass, linkClass, secondaryClass } from "./controls";

export function WorkspaceList({ session }: { session: SessionSummary }) {
  const router = useRouter();
  const { busy, error, run } = useIdentityAction();

  return (
    <div className="max-w-2xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageHeading>Workspaces</PageHeading>
        <button
          type="button"
          className={secondaryClass}
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await logout();
              await router.invalidate();
            }, "Could not sign out. Try again.")
          }
        >
          Sign out
        </button>
      </div>
      {session.workspaces.length ? (
        <ul className="divide-y divide-stone-200 rounded-md border border-stone-200 bg-white">
          {session.workspaces.map((workspace) => (
            <li key={workspace.id} className="flex items-center justify-between gap-3 px-4 py-3">
              <Link
                to="/workspaces/$workspaceId"
                params={{ workspaceId: workspace.id }}
                className={linkClass}
              >
                {workspace.name}
              </Link>
              <span className="text-sm capitalize text-stone-700">{workspace.role}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-stone-700">You do not belong to any workspaces yet.</p>
      )}
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          const name = field(event, "name");
          void run(async () => {
            const workspace = await createWorkspace(name);
            await router.navigate({
              to: "/workspaces/$workspaceId",
              params: { workspaceId: workspace.id },
            });
          }, "Could not create the workspace. Check the name and try again.");
        }}
      >
        <label className="block min-w-48 text-sm">
          Workspace name
          <input name="name" className={inputClass} required maxLength={120} />
        </label>
        <button type="submit" className={buttonClass} disabled={busy}>
          Create workspace
        </button>
      </form>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          const token = field(event, "token");
          void run(async () => {
            await acceptInvitation(token);
            await router.invalidate();
          }, "Could not accept the invitation. Check the code or ask the workspace owner for a new one.");
        }}
      >
        <label className="block min-w-48 text-sm">
          Workspace invitation code
          <input name="token" className={inputClass} type="password" autoComplete="off" required />
        </label>
        <button type="submit" className={secondaryClass} disabled={busy}>
          Accept invitation
        </button>
      </form>
      {error && <ActionError message={error} />}
    </div>
  );
}

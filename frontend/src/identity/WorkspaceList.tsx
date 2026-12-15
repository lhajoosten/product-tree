import { Link, useRouter } from "@tanstack/react-router";
import { useState } from "react";

import { PageHeading } from "../PageHeading";
import { createWorkspace, logout } from "../api/identity";
import type { SessionSummary } from "../api/generated/types.gen";
import { JoinWorkspace } from "./JoinWorkspace";
import { useIdentityAction } from "./action";
import {
  AccessFeedback,
  ActionFeedback,
  buttonClass,
  field,
  inputClass,
  secondaryClass,
} from "./controls";
import { useIdentityDraft, useIdentityRecovery } from "./recovery";

export function WorkspaceList({ session, joining }: { session: SessionSummary; joining: boolean }) {
  const router = useRouter();
  const { busy, feedback, run } = useIdentityAction();
  const workspaceName = useIdentityDraft("new-workspace");
  const [accepted, setAccepted] = useState(false);
  const recovery = useIdentityRecovery();
  const [creating, setCreating] = useState(Boolean(workspaceName.value));

  if (joining)
    return <JoinWorkspace account={session.account} onAccepted={() => setAccepted(true)} />;
  return (
    <div className="picker mx-auto max-w-[600px] space-y-6 sm:mt-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <PageHeading focus>Choose a workspace</PageHeading>
          <p className="mt-2 wrap-anywhere text-[15px] text-slate-600">
            Signed in as {session.account.name}
          </p>
        </div>
        <button
          type="button"
          className={secondaryClass}
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await logout();
              await router.invalidate({ sync: true });
              recovery?.clear();
            }, "Could not sign out. Try again.")
          }
        >
          Sign out
        </button>
      </div>
      {accepted && (
        <output className="flex items-start gap-3 rounded-lg bg-[#ecf7f0] p-4 text-sm text-teal-900">
          <span aria-hidden="true">✓</span>Invitation accepted. Choose a workspace to open.
        </output>
      )}
      {session.workspaces.length ? (
        <ul className="divide-y divide-[#d7e4dc] border-y border-[#d7e4dc]">
          {session.workspaces.map((workspace) => (
            <li key={workspace.id} className="flex items-center justify-between gap-3 py-4">
              <Link
                to="/workspaces/$workspaceId"
                params={{ workspaceId: workspace.id }}
                className="flex min-w-0 items-center gap-3 wrap-anywhere text-[15px] font-semibold hover:underline"
              >
                <span
                  aria-hidden="true"
                  className="grid size-9 shrink-0 place-items-center rounded-lg bg-[#dfeeea] text-teal-900"
                >
                  {Array.from(workspace.name)[0]}
                </span>
                {workspace.name}
              </Link>
              <span className="text-sm capitalize text-stone-700">
                {workspace.role}{" "}
                <span aria-hidden="true" className="ml-3 text-lg">
                  ›
                </span>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-stone-700">You do not belong to any workspaces yet.</p>
      )}
      <div className="flex flex-wrap items-start gap-6 text-sm font-medium text-teal-900">
        <Link
          to="/"
          search={{ join: true }}
          onClick={() => setAccepted(false)}
          className="hover:underline"
        >
          Join with a code
        </Link>
        <details open={creating} onToggle={(event) => setCreating(event.currentTarget.open)}>
          <summary className="cursor-pointer list-none hover:underline">＋ New workspace</summary>
          <form
            className="mt-3 flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              const name = field(event, "name");
              void run(async () => {
                const workspace = await createWorkspace(name);
                workspaceName.clear();
                await router.navigate({
                  to: "/workspaces/$workspaceId",
                  params: { workspaceId: workspace.id },
                });
              }, "Could not create the workspace. Check the name and try again.");
            }}
          >
            <label className="block min-w-48 text-sm">
              Workspace name
              <input
                name="name"
                className={inputClass}
                required
                maxLength={120}
                value={workspaceName.value}
                onChange={(event) => workspaceName.set(event.currentTarget.value)}
              />
            </label>
            <button type="submit" className={buttonClass} disabled={busy}>
              Create workspace
            </button>
          </form>
        </details>
      </div>
      <AccessFeedback />
      {feedback && <ActionFeedback feedback={feedback} />}
    </div>
  );
}

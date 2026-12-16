import { actionButton, controlInput } from "@/core/ui/controls";
import { useAppForm, useStore } from "@/core/form/use-app-form";
import { Ticket } from "@/core/icons";
import { Button } from "@/core/ui/Button";
import { Link, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { PageHeading } from "@/core/components/PageHeading";
import { skipped } from "@/core/query/query";
import { useWorkspaceCreation } from "@/features/identity/hooks/use-workspace-creation";
import type { SessionSummary } from "@/api/generated/types.gen";
import { WorkspaceLinks } from "./Navigation";
import { JoinWorkspace } from "./JoinWorkspace";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";
import { AccessFeedback, ActionFeedback } from "./controls";
import { useIdentityDraft } from "@/features/identity/hooks/use-identity-draft";

export function WorkspaceList({ session, joining }: { session: SessionSummary; joining: boolean }) {
  const router = useRouter();
  const mutation = useWorkspaceCreation(session.account.id);
  const { busy, feedback, run } = useIdentityAction();
  const workspaceName = useIdentityDraft("new-workspace");
  const form = useAppForm({
    defaultValues: { name: workspaceName.value },
    onSubmit: ({ value }) => {
      const name = value.name.trim();
      return run(async () => {
        const href = router.state.location.href;
        const workspace = await mutation.run(name);
        if (workspace === skipped || router.state.location.href !== href) return;
        workspaceName.clear();
        await router.navigate({
          to: "/workspaces/$workspaceId",
          params: { workspaceId: workspace.id },
        });
      }, "Could not create the workspace. Check the name and try again.");
    },
  });
  const name = useStore(form.store, (state) => state.values.name);
  const [accepted, setAccepted] = useState(false);

  const [creating, setCreating] = useState(Boolean(workspaceName.value));

  if (joining)
    return <JoinWorkspace account={session.account} onAccepted={() => setAccepted(true)} />;
  return (
    <div data-view="picker" className="mx-auto max-w-[600px] space-y-6 mt-7 sm:mt-10">
      <div>
        <PageHeading focus>Choose a workspace</PageHeading>
        <p className="mt-2 wrap-anywhere text-[15px] text-slate-600">
          Signed in as {session.account.name}
        </p>
      </div>
      {accepted && (
        <output className="flex items-start gap-3 rounded-lg bg-[#ecf7f0] p-4 text-sm text-teal-900">
          <span aria-hidden="true">✓</span>Invitation accepted. Choose a workspace to open.
        </output>
      )}
      {session.workspaces.length ? (
        <WorkspaceLinks workspaces={session.workspaces} />
      ) : (
        <p className="text-stone-700">You do not belong to any workspaces yet.</p>
      )}
      <div className="flex flex-wrap items-start justify-between sm:justify-start gap-x-4 gap-y-3 sm:gap-6 text-sm font-medium text-teal-900">
        <Link
          to="/"
          search={{ join: true }}
          onClick={() => setAccepted(false)}
          className="inline-flex items-center gap-2 hover:underline"
        >
          <Ticket aria-hidden="true" size="16" strokeWidth="1.6" />
          Join with a code
        </Link>
        <details open={creating} onToggle={(event) => setCreating(event.currentTarget.open)}>
          <summary className="cursor-pointer list-none hover:underline">＋ New workspace</summary>
          <form
            className="mt-3 flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void form.handleSubmit();
            }}
          >
            <label className="block min-w-48 text-sm">
              Workspace name
              <input
                name="name"
                className={controlInput()}
                required
                maxLength={120}
                value={name}
                onChange={(event) => {
                  form.setFieldValue("name", event.currentTarget.value);
                  workspaceName.set(event.currentTarget.value);
                }}
              />
            </label>
            <Button
              loading={busy}
              disabled={mutation.busy}
              type="submit"
              className={actionButton()}
            >
              Create workspace
            </Button>
          </form>
        </details>
      </div>
      <AccessFeedback />
      {feedback && <ActionFeedback feedback={feedback} />}
    </div>
  );
}

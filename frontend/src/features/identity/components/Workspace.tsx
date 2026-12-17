import { actionButton, controlInput } from "@/core/ui/controls";
import { useAppForm, useStore } from "@/core/form/use-app-form";
import { Button } from "@/core/ui/Button";
import { skipped, useRouteQuery, defineQuery, useAppQuery } from "@/core/query/query";
import { useRef, useCallback } from "react";
import { PageHeading } from "@/core/components/PageHeading";
import { membersQuery, workspaceKey } from "@/features/identity/lib/workspace-query";
import { useWorkspaceRename } from "@/features/identity/hooks/use-workspace-rename";
import type { WorkspaceSummary } from "@/api/generated/types.gen";
import { InvitationDialog } from "./InvitationDialog";
import { PendingInvitations } from "./PendingInvitations";

import { listInvitations } from "@/api/invitations";
import { Roster } from "./Roster";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";
import { AccessFeedback, ActionFeedback } from "./controls";
import { useIdentityDraft } from "@/features/identity/hooks/use-identity-draft";

export function MemberManagement({
  workspace,
  accountId,
  inviting,
  setInviting,
}: {
  workspace: WorkspaceSummary;
  accountId: string;
  inviting: boolean;
  setInviting: (open: boolean) => void;
}) {
  const members = useRouteQuery(membersQuery(accountId, workspace.id));
  const {
    data: directory,
    refetch,
    isError,
  } = useAppQuery(
    defineQuery([...workspaceKey(accountId, workspace.id), "invitations"], (signal) =>
      listInvitations(workspace.id, signal),
    ),
  );
  const refresh = useCallback(() => {
    void refetch();
  }, [refetch]);
  const invite = useRef<HTMLButtonElement>(null);
  return (
    <section aria-label="Workspace membership" className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PageHeading focus>Members</PageHeading>
        <button
          type="button"
          ref={invite}
          disabled={!directory || isError}
          className={actionButton()}
          aria-haspopup="dialog"
          onClick={() => setInviting(true)}
        >
          <span aria-hidden="true">＋ </span>Invite member
        </button>
      </div>
      <AccessFeedback />
      {isError && (
        <p role="alert">
          Couldn’t load invitations.{" "}
          <button className="text-link hover:underline" type="button" onClick={refresh}>
            Try again
          </button>
        </p>
      )}
      {inviting && directory && !isError && (
        <InvitationDialog
          emailEnabled={directory.enabled}
          refresh={refresh}
          workspace={workspace}
          accountId={accountId}
          onClose={() => {
            setInviting(false);
            invite.current?.focus();
          }}
        />
      )}
      {directory && !isError && (directory.enabled || directory.pending.length > 0) && (
        <PendingInvitations
          directory={directory}
          refresh={refresh}
          accountId={accountId}
          workspaceId={workspace.id}
        />
      )}
      <Roster workspace={workspace} members={members} accountId={accountId} fallback={invite} />
    </section>
  );
}

export function WorkspaceSettings({
  accountId,
  workspace,
}: {
  accountId: string;
  workspace: WorkspaceSummary;
}) {
  const mutation = useWorkspaceRename(accountId, workspace.id);
  const { busy, feedback, run } = useIdentityAction();
  const nameDraft = useIdentityDraft("workspace-name", workspace.name);
  const form = useAppForm({
    defaultValues: { name: nameDraft.value },
    onSubmit: ({ value }) => {
      const name = value.name.trim();
      return run(async () => {
        if ((await mutation.run(name)) !== skipped) nameDraft.clear();
      }, "Could not rename the workspace. Check the name and try again.");
    },
  });
  const name = useStore(form.store, (state) => state.values.name);

  return (
    <div className="max-w-2xl space-y-6">
      <PageHeading focus>Settings</PageHeading>
      <form
        className="flex flex-wrap items-end gap-3 rounded-xl border border-divider bg-raised p-4 sm:p-6"
        onSubmit={(event) => {
          event.preventDefault();
          void form.handleSubmit();
        }}
      >
        <label className="grid min-w-0 flex-auto gap-2 text-sm font-medium">
          Workspace name
          <input
            name="name"
            value={name}
            onChange={(event) => {
              form.setFieldValue("name", event.currentTarget.value);
              nameDraft.set(event.currentTarget.value);
            }}
            className={controlInput()}
            required
            maxLength={120}
          />
        </label>
        <Button loading={busy} disabled={mutation.busy} type="submit" className={actionButton()}>
          Rename workspace
        </Button>
      </form>
      <AccessFeedback />
      {feedback && <ActionFeedback feedback={feedback} />}
    </div>
  );
}

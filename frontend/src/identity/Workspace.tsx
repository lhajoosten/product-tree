import { Button } from "../components/Button";
import { useRouter } from "@tanstack/react-router";
import { useRef } from "react";

import { PageHeading } from "../PageHeading";
import { renameWorkspace } from "../api/identity";
import type { MemberSummary, WorkspaceSummary } from "../api/generated/types.gen";
import { InvitationDialog } from "./InvitationDialog";
import { Roster } from "./Roster";
import { useIdentityAction } from "./action";
import {
  AccessFeedback,
  ActionFeedback,
  buttonClass,
  field,
  inputClass,
  secondaryClass,
} from "./controls";
import { useIdentityDraft } from "./recovery";

export function MemberManagement({
  workspace,
  members,
  accountId,
  inviting,
  setInviting,
}: {
  workspace: WorkspaceSummary;
  members: MemberSummary[];
  accountId: string;
  inviting: boolean;
  setInviting: (open: boolean) => void;
}) {
  const invite = useRef<HTMLButtonElement>(null);
  return (
    <section aria-label="Workspace membership" className="space-y-6">
      <div className="flex items-center justify-between gap-2">
        <PageHeading focus>Members</PageHeading>
        <button
          type="button"
          ref={invite}
          className={buttonClass}
          aria-haspopup="dialog"
          onClick={() => setInviting(true)}
        >
          <span aria-hidden="true">＋ </span>Invite member
        </button>
      </div>
      <AccessFeedback />
      {inviting && (
        <InvitationDialog
          workspace={workspace}
          accountId={accountId}
          onClose={() => {
            setInviting(false);
            invite.current?.focus();
          }}
        />
      )}
      <Roster workspace={workspace} members={members} accountId={accountId} fallback={invite} />
    </section>
  );
}

export function WorkspaceSettings({ workspace }: { workspace: WorkspaceSummary }) {
  const router = useRouter();
  const { busy, feedback, run } = useIdentityAction();
  const nameDraft = useIdentityDraft("workspace-name", workspace.name);

  return (
    <div className="max-w-2xl space-y-6">
      <PageHeading focus>Settings</PageHeading>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          const name = field(event, "name");
          void run(
            async () => {
              await renameWorkspace(workspace.id, name);
              await router.invalidate({ sync: true });
              nameDraft.clear();
            },
            "Could not rename the workspace. Check the name and try again.",
            { success: "Workspace renamed." },
          );
        }}
      >
        <label className="block min-w-48 text-sm">
          Workspace name
          <input
            name="name"
            value={nameDraft.value}
            onChange={(event) => nameDraft.set(event.currentTarget.value)}
            className={inputClass}
            required
            maxLength={120}
          />
        </label>
        <Button loading={busy} type="submit" className={secondaryClass}>
          Rename workspace
        </Button>
      </form>
      <AccessFeedback />
      {feedback && <ActionFeedback feedback={feedback} />}
    </div>
  );
}

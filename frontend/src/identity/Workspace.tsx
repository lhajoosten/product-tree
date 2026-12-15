import { useRouter } from "@tanstack/react-router";
import { useRef, useState } from "react";

import { PageHeading } from "../PageHeading";
import { issueInvitation, renameWorkspace } from "../api/identity";
import type { MemberSummary, WorkspaceSummary } from "../api/generated/types.gen";
import { zRole } from "../api/generated/zod.gen";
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
import { useIdentityDraft, useIdentityRecovery } from "./recovery";

function RolePicker({
  draftKey,
  initial,
  label,
}: {
  draftKey: string;
  initial: string;
  label: string;
}) {
  const draft = useIdentityDraft(draftKey, initial);
  return (
    <label className="block min-w-28 text-sm">
      {label}
      <select
        name="role"
        className={inputClass}
        value={draft.value}
        onChange={(event) => draft.set(event.currentTarget.value)}
      >
        <option value="viewer">Viewer</option>
        <option value="editor">Editor</option>
        <option value="owner">Owner</option>
      </select>
    </label>
  );
}

export function MemberManagement({
  workspace,
  members,
  accountId,
}: {
  workspace: WorkspaceSummary;
  members: MemberSummary[];
  accountId: string;
}) {
  const recovery = useIdentityRecovery();
  const [inviting, setInviting] = useState(Boolean(recovery?.state.fields["invitation-role"]));
  const invite = useRef<HTMLButtonElement>(null);
  return (
    <section aria-label="Workspace membership" className="space-y-5">
      <div className="flex items-center justify-between gap-2">
        <PageHeading focus>Members</PageHeading>
        <button
          type="button"
          ref={invite}
          className={buttonClass}
          aria-expanded={inviting}
          onClick={() => setInviting(!inviting)}
        >
          <span aria-hidden="true">＋ </span>Invite member
        </button>
      </div>
      <AccessFeedback />
      <div hidden={!inviting}>
        <InvitationForm id={workspace.id} />
      </div>
      <Roster workspace={workspace} members={members} accountId={accountId} fallback={invite} />
    </section>
  );
}

function InvitationForm({ id }: { id: string }) {
  const { busy, feedback, run, verify } = useIdentityAction();
  const [invitation, setInvitation] = useState("");
  return (
    <div className="space-y-4">
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          const role = field(event, "role");
          void run(async () => {
            setInvitation(await issueInvitation(id, zRole.parse(role)));
          }, "Could not issue the invitation. Try again.");
        }}
      >
        <RolePicker draftKey="invitation-role" initial="viewer" label="Invitation role" />
        <button type="submit" className={buttonClass} disabled={busy}>
          Issue invitation
        </button>
      </form>
      {invitation && (
        <div>
          <label className="block text-sm">
            Invitation code
            <input readOnly value={invitation} className={inputClass} />
          </label>
          <p className="mt-1 text-sm text-stone-700">
            Share the single-use code privately with the intended recipient. It expires after 24
            hours.
          </p>
        </div>
      )}
      {feedback && <ActionFeedback feedback={feedback} busy={busy} verify={() => void verify()} />}
    </div>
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
          void run(async () => {
            await renameWorkspace(workspace.id, name);
            await router.invalidate({ sync: true });
            nameDraft.clear();
          }, "Could not rename the workspace. Check the name and try again.");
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
        <button type="submit" className={secondaryClass} disabled={busy}>
          Rename workspace
        </button>
      </form>
      <AccessFeedback />
      {feedback && <ActionFeedback feedback={feedback} />}
    </div>
  );
}

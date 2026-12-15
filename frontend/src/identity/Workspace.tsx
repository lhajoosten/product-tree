import { useRouter } from "@tanstack/react-router";
import { useState } from "react";

import { PageHeading } from "../PageHeading";
import { changeMember, issueInvitation, removeMember, renameWorkspace } from "../api/identity";
import type { MemberSummary, WorkspaceSummary } from "../api/generated/types.gen";
import { zRole } from "../api/generated/zod.gen";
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

function MemberManagement({ id, members }: { id: string; members: MemberSummary[] }) {
  const router = useRouter();
  const { busy, feedback, run, verify } = useIdentityAction();
  const [invitation, setInvitation] = useState("");
  const recovery = useIdentityRecovery();

  return (
    <section className="space-y-4" aria-label="Workspace membership">
      <h2 className="text-xl font-semibold">Members</h2>
      <ul className="divide-y divide-stone-200">
        {members.map((member) => (
          <li key={member.id} className="py-2">
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(event) => {
                const role = field(event, "role");
                void run(async () => {
                  await changeMember(id, member.id, zRole.parse(role));
                  await router.invalidate({ sync: true });
                  recovery?.clearField(`member-role-${member.id}`);
                }, "Could not change the role. The workspace must have an Owner.");
              }}
            >
              <RolePicker
                draftKey={`member-role-${member.id}`}
                initial={member.role}
                label={member.name}
              />
              <button type="submit" className={secondaryClass} disabled={busy}>
                Save role
              </button>
              <button
                type="button"
                className={secondaryClass}
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await removeMember(id, member.id);
                    await router.invalidate({ sync: true });
                    recovery?.clearField(`member-role-${member.id}`);
                  }, "Could not remove the member. The workspace must have an Owner.")
                }
              >
                Remove {member.name}
              </button>
            </form>
          </li>
        ))}
      </ul>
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
    </section>
  );
}

export function Workspace({
  workspace,
  members,
}: {
  workspace: WorkspaceSummary;
  members: MemberSummary[];
}) {
  const router = useRouter();
  const { busy, feedback, run } = useIdentityAction();
  const nameDraft = useIdentityDraft("workspace-name", workspace.name);

  return (
    <div className="max-w-2xl space-y-6">
      <div className="space-y-1">
        <PageHeading focus>{workspace.name}</PageHeading>
        <p className="text-sm capitalize text-stone-700">{workspace.role}</p>
      </div>
      {workspace.role !== "viewer" && (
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
      )}
      <AccessFeedback />
      {feedback && <ActionFeedback feedback={feedback} />}
      {workspace.role === "owner" && <MemberManagement id={workspace.id} members={members} />}
    </div>
  );
}

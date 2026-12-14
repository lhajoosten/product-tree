import { useRouter } from "@tanstack/react-router";
import { useState } from "react";

import { PageHeading } from "../PageHeading";
import {
  changeMember,
  getSession,
  issueInvitation,
  removeMember,
  renameWorkspace,
  signInWithPasskey,
} from "../api/identity";
import type { MemberSummary, WorkspaceSummary } from "../api/generated/types.gen";
import { zRole } from "../api/generated/zod.gen";
import { useIdentityAction } from "./action";
import { ActionError, buttonClass, field, inputClass, secondaryClass } from "./controls";

function RolePicker({ initial, label }: { initial: string; label: string }) {
  return (
    <label className="block min-w-28 text-sm">
      {label}
      <select name="role" className={inputClass} defaultValue={initial}>
        <option value="viewer">Viewer</option>
        <option value="editor">Editor</option>
        <option value="owner">Owner</option>
      </select>
    </label>
  );
}

function MemberManagement({ id, members }: { id: string; members: MemberSummary[] }) {
  const router = useRouter();
  const { busy, error, run } = useIdentityAction();
  const [invitation, setInvitation] = useState("");

  async function verifyOwner() {
    const session = await getSession();
    if (session?.freshly_verified !== true) await signInWithPasskey(true);
  }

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
                  await verifyOwner();
                  await changeMember(id, member.id, zRole.parse(role));
                  await router.invalidate();
                }, "Could not change the role. The workspace must have an Owner.");
              }}
            >
              <RolePicker key={member.role} initial={member.role} label={member.name} />
              <button type="submit" className={secondaryClass} disabled={busy}>
                Save role
              </button>
              <button
                type="button"
                className={secondaryClass}
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await verifyOwner();
                    await removeMember(id, member.id);
                    await router.invalidate();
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
            await verifyOwner();
            setInvitation(await issueInvitation(id, zRole.parse(role)));
          }, "Could not issue the invitation. Try again.");
        }}
      >
        <RolePicker initial="viewer" label="Invitation role" />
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
      {error && <ActionError message={error} />}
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
  const { busy, error, run } = useIdentityAction();

  return (
    <div className="max-w-2xl space-y-6">
      <div className="space-y-1">
        <PageHeading>{workspace.name}</PageHeading>
        <p className="text-sm capitalize text-stone-700">{workspace.role}</p>
      </div>
      {workspace.role !== "viewer" && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            const name = field(event, "name");
            void run(async () => {
              await renameWorkspace(workspace.id, name);
              await router.invalidate();
            }, "Could not rename the workspace. Check the name and try again.");
          }}
        >
          <label className="block min-w-48 text-sm">
            Workspace name
            <input
              key={workspace.name}
              name="name"
              defaultValue={workspace.name}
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
      {error && <ActionError message={error} />}
      {workspace.role === "owner" && <MemberManagement id={workspace.id} members={members} />}
    </div>
  );
}

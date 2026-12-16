import { DataTable } from "@/core/table/DataTable";
import { columnsFor, useAppTable } from "@/core/table/use-app-table";
import { Lock } from "@/core/icons";
import { useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import type { MemberSummary, WorkspaceSummary } from "@/api/generated/types.gen";
import { MemberDialog } from "./MemberDialog";
import { Avatar } from "./Navigation";
import { ActionFeedback } from "./controls";
import type { IdentityFeedback } from "@/features/identity/lib/feedback";
import { useIdentityRecovery } from "@/features/identity/hooks/use-identity-recovery";

type Props = {
  workspace: WorkspaceSummary;
  members: MemberSummary[];
  accountId: string;
  fallback: RefObject<HTMLButtonElement | null>;
};

function OnlyOwner() {
  return (
    <span className="flex items-center gap-1 text-[13px] text-slate-600">
      <Lock aria-hidden="true" size="14" strokeWidth="1.7" />
      Only Owner
    </span>
  );
}

type MemberRow = {
  member: MemberSummary;
  self: boolean;
  locked: boolean;
  duplicate: boolean;
  onManage: () => void;
  trigger?: RefObject<HTMLButtonElement | null>;
};
const column = columnsFor<MemberRow>();
const columns = column.columns([
  column.accessor((row) => row.member.name, {
    id: "name",
    header: "Member",
    cell: ({ row }) => {
      const { member, self, duplicate } = row.original;
      return (
        <div className="flex items-center gap-2 pr-1">
          <span className="hidden sm:block">
            <Avatar name={member.name} />
          </span>
          <div className="min-w-0">
            <span className="font-semibold">{member.name}</span>
            {self && <span className="ml-2 text-xs text-slate-600">You</span>}
            {duplicate && <span className="block text-xs text-slate-600">{member.id}</span>}
          </div>
        </div>
      );
    },
  }),
  column.accessor((row) => row.member.role, {
    id: "role",
    header: "Role",
    cell: (info) => <span className="text-slate-600 capitalize">{info.getValue()}</span>,
  }),
  column.display({
    id: "manage",
    header: "Access",
    cell: ({ row }) => {
      const { member, locked, self, duplicate, trigger, onManage } = row.original;
      return locked ? (
        <OnlyOwner />
      ) : (
        <button
          type="button"
          className="min-h-9 font-semibold text-teal-900 hover:underline"
          aria-label={`Manage ${member.name}${self ? " (you)" : ""}${duplicate ? " " + member.id : ""}`}
          ref={trigger}
          onClick={onManage}
        >
          Manage
        </button>
      );
    },
  }),
]);

function duplicateNames(members: MemberSummary[]) {
  const names = new Set<string>();
  const duplicates = new Set<string>();
  for (const member of members) {
    if (names.has(member.name)) duplicates.add(member.name);
    names.add(member.name);
  }
  return duplicates;
}

export function Roster({ workspace, members, accountId, fallback }: Props) {
  const recovery = useIdentityRecovery();
  const [selected, setSelected] = useState(() =>
    members.find((member) => recovery?.state.fields[roleKey(member)]),
  );
  const [notice, setNotice] = useState<IdentityFeedback>();
  const trigger = useRef<HTMLButtonElement | null>(null);
  const lastTrigger = useRef<HTMLButtonElement | null>(null);
  const owners = members.filter((member) => member.role === "owner");
  const locked = owners.length === 1 ? owners[0]?.id : undefined;
  const duplicates = duplicateNames(members);
  const current = members.find((member) => member.id === selected?.id);

  const table = useAppTable({
    data: members.map((member) => ({
      member,
      self: member.id === accountId,
      locked: member.id === locked,
      duplicate: duplicates.has(member.name),
      trigger: selected?.id === member.id ? trigger : undefined,
      onManage: () => {
        setNotice(undefined);
        setSelected(member);
      },
    })),
    columns,
    getRowId: (row) => row.member.id,
    sorting: true,
  });

  // Verification refreshes the roster. Discard stale decisions before the next paint.
  if (selected && (current?.role !== selected.role || selected.id === locked)) {
    setSelected(undefined);
    setNotice({
      kind: "error",
      message: "Membership changed. Review the current members before trying again.",
    });
  }
  useEffect(() => {
    // Drop any draft that no longer belongs to a manageable member and role.
    if (recovery) {
      for (const key of Object.keys(recovery.state.fields)) {
        if (
          key.startsWith("member-role-") &&
          !members.some((member) => member.id !== locked && roleKey(member) === key)
        )
          recovery.clearField(key);
      }
    }
  }, [members, locked, recovery]);

  useEffect(() => {
    if (selected) lastTrigger.current = trigger.current;
    else if (lastTrigger.current) {
      (lastTrigger.current.isConnected ? lastTrigger.current : fallback.current)?.focus();
      lastTrigger.current = null;
    }
  }, [selected, fallback, trigger, lastTrigger]);

  return (
    <>
      {notice && <ActionFeedback feedback={notice} />}
      <DataTable label="Workspace members" table={table} />
      {locked && (
        <p className="text-[13px] text-slate-600">
          Assign another Owner before changing your own access.
        </p>
      )}
      {selected && (
        <MemberDialog
          accountId={accountId}
          workspace={workspace}
          member={selected}
          draftKey={roleKey(selected)}
          duplicate={duplicates.has(selected.name)}
          onClose={(feedback) => {
            setNotice(feedback);
            setSelected(undefined);
          }}
        />
      )}
    </>
  );
}

function roleKey(member: MemberSummary) {
  return `member-role-${member.id}-${member.role}`;
}

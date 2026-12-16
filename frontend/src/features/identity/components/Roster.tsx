import { useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import type { MemberSummary, WorkspaceSummary } from "../../../api/generated/types.gen";
import { MemberDialog } from "./MemberDialog";
import { Avatar } from "./Navigation";
import { ActionFeedback } from "./controls";
import type { IdentityFeedback } from "../lib/feedback";
import { useIdentityRecovery } from "../hooks/use-identity-recovery";

type Props = {
  workspace: WorkspaceSummary;
  members: MemberSummary[];
  accountId: string;
  fallback: RefObject<HTMLButtonElement | null>;
};

function OnlyOwner() {
  return (
    <span className="flex items-center gap-1 text-[13px] text-slate-600">
      <svg
        aria-hidden="true"
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
      >
        <path d="M5 10h14v12H5zM8 10V6a4 4 0 0 1 8 0v4M12 15v3" />
      </svg>
      Only Owner
    </span>
  );
}

function MemberRow({
  member,
  self,
  locked,
  duplicate,
  onManage,
  trigger,
}: {
  member: MemberSummary;
  self: boolean;
  locked: boolean;
  duplicate: boolean;
  onManage: () => void;
  trigger?: RefObject<HTMLButtonElement | null>;
}) {
  return (
    <li className="grid min-h-16 grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-1 py-3 text-sm sm:grid-cols-[auto_1fr_25%_6rem]">
      <span className="row-span-2 sm:row-span-1">
        <Avatar name={member.name} />
      </span>
      <div className="min-w-0 wrap-anywhere">
        <span className="font-semibold">{member.name}</span>
        {self && <span className="ml-2 text-xs text-slate-600">You</span>}
        {duplicate && <span className="block text-xs text-slate-600">{member.id}</span>}
      </div>
      <span className="col-start-2 text-slate-600 capitalize sm:col-start-3">{member.role}</span>
      <div className="col-start-3 row-span-2 row-start-1 justify-self-end sm:col-start-4 sm:row-span-1 sm:row-start-1">
        {locked ? (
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
        )}
      </div>
    </li>
  );
}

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
  }, [selected, fallback]);

  return (
    <>
      {notice && <ActionFeedback feedback={notice} />}
      <ul className="divide-y divide-[#d7e4dc] border-y border-[#d7e4dc]">
        {members.map((member) => (
          <MemberRow
            key={member.id}
            member={member}
            self={member.id === accountId}
            locked={member.id === locked}
            duplicate={duplicates.has(member.name)}
            trigger={selected?.id === member.id ? trigger : undefined}
            onManage={() => {
              setNotice(undefined);
              setSelected(member);
            }}
          />
        ))}
      </ul>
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

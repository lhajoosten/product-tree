import { RenameDialog } from "./Rename";
import { DialogNotifications } from "@/core/components/Feedback";
import { Avatar } from "@/core/ui/Avatar";
import { DataTable } from "@/core/table/DataTable";
import { columnsFor, useAppTable } from "@/core/table/use-app-table";
import { AccessActions } from "./ItemActions";
import { X } from "@/core/icons";
import { Spinner } from "@/core/ui/Button";
import { LoadingPanel } from "@/core/components/LoadingPage";
import { useId, useRef, useState } from "react";
import type { ProductRole, ProductSummary, WorkspaceSummary } from "@/api/generated/types.gen";
import { zProductRole } from "@/api/generated/zod.gen";
import { useProductRoles } from "@/features/products/hooks/use-product-roles";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";
import { ActionFeedback } from "@/features/identity/components/controls";

const labels: Record<ProductRole, [string, string]> = {
  developer: ["Developer", "Start, record and submit implementation work"],
  technical_reviewer: [
    "Technical reviewer",
    "Review work and decide independent dependency overrides",
  ],
  verifier: ["Verifier", "Verify criteria with evidence"],
  product_approver: ["Product approver", "Accept or reject backlog items"],
  baseline_approver: ["Baseline approver", "Lock baselines and decide revisions"],
};

function Summary({ roles }: { roles: ProductRole[] }) {
  return roles.length ? (
    <ul className="space-y-1" aria-live="polite">
      {roles.map((role) => (
        <li key={role}>
          <strong>{labels[role][0]}</strong> · {labels[role][1]}
        </li>
      ))}
    </ul>
  ) : (
    <p>No additional responsibilities.</p>
  );
}

export function ProductRoles({
  settings = false,
  accountId,
  product,
  workspace,
}: {
  accountId: string;
  product: ProductSummary;
  settings?: boolean;
  workspace: WorkspaceSummary;
}) {
  const action = useIdentityAction();
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const owner = workspace.role === "owner";
  const [expanded, setExpanded] = useState(false);
  const roles = useProductRoles(accountId, workspace.id, product.id, owner);
  const [renaming, setRenaming] = useState(false);
  const data = expanded && action.pending !== "load" ? roles.data : undefined;
  function open() {
    if (action.busy) return;
    dialog.current?.showModal();
    setExpanded(true);
    void action.run(roles.load, "Could not load product roles.", { target: "load" });
  }
  function change(member: string, role: ProductRole, grant: boolean) {
    void action.run(
      async () => {
        await roles.mutation.run({ member, role, grant });
      },
      "Could not change product roles. Check the current assignments before retrying.",
      { target: member + role },
    );
  }
  return (
    <>
      {renaming && (
        <RenameDialog
          accountId={accountId}
          workspace={workspace}
          productId={product.id}
          target={{ kind: "product", id: product.id, expected_name: product.name }}
          close={() => setRenaming(false)}
        />
      )}
      <AccessActions
        settings={settings}
        rename={() => setRenaming(true)}
        name={product.name}
        owner={owner}
        busy={action.pending === "load"}
        open={open}
      />
      <dialog
        ref={dialog}
        aria-labelledby={title}
        onClose={() => setExpanded(false)}
        onCancel={(event) => {
          if (roles.mutation.busy) event.preventDefault();
        }}
        className="mx-auto mt-[18dvh] max-h-[74dvh] w-[calc(100%-24px)] max-w-2xl rounded-xl border border-divider bg-raised p-4 text-sm text-foreground shadow-xl backdrop:bg-scrim sm:p-6"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 id={title} className="text-lg font-semibold wrap-anywhere">
            Access to {product.name}
          </h2>
          <button
            type="button"
            className="grid size-10 shrink-0 place-items-center rounded-md hover:bg-hover"
            aria-label="Close"
            disabled={roles.mutation.busy}
            onClick={() => dialog.current?.close()}
          >
            <X aria-hidden="true" className="size-5" />
          </button>
        </div>
        {action.pending === "load" && (
          <div className="mt-2">
            <LoadingPanel name="roles" message="Loading product roles…" />
          </div>
        )}
        {action.feedback && (
          <ActionFeedback feedback={action.feedback} busy={action.busy} verify={action.verify} />
        )}
        {data && (
          <RolePanel
            data={data}
            pending={action.pending}
            change={change}
            disabled={roles.mutation.busy || action.busy || action.feedback?.kind === "verify"}
          />
        )}
        {expanded && <DialogNotifications />}
      </dialog>
    </>
  );
}

type Directory = Extract<ReturnType<typeof useProductRoles>["data"], { kind: "directory" }>;

type RoleRow = {
  member: Directory["members"][number];
  disabled: boolean;
  pending?: string;
  duplicate: boolean;
  change: (member: string, role: ProductRole, grant: boolean) => void;
};
function RolePanel({
  data,
  ...actions
}: Pick<RoleRow, "disabled" | "pending" | "change"> & {
  data: NonNullable<ReturnType<typeof useProductRoles>["data"]>;
}) {
  return (
    <div data-layout="roles" className="mt-2 space-y-3 rounded-lg bg-inset p-3 sm:p-4">
      {data.kind === "personal" ? (
        <Summary roles={data.roles} />
      ) : (
        <RoleDirectory members={data.members} {...actions} />
      )}
    </div>
  );
}

const column = columnsFor<RoleRow>();
const columns = column.columns([
  column.accessor((row) => row.member.name, {
    id: "name",
    header: "Member",
    cell: ({ row }) => {
      const { member, duplicate } = row.original;
      return (
        <div className="pr-2 font-semibold">
          {member.name} · {member.role} {duplicate && <small>{member.id}</small>}
        </div>
      );
    },
  }),
  column.display({
    id: "responsibilities",
    header: "Product roles",
    cell: ({ row }) => <MemberRoles {...row.original} />,
  }),
]);
function RoleDirectory({
  members,
  ...actions
}: Pick<RoleRow, "disabled" | "pending" | "change"> & { members: Directory["members"] }) {
  const counts = new Map<string, number>();
  for (const { name } of members) counts.set(name, (counts.get(name) ?? 0) + 1);
  const table = useAppTable({
    data: members.map((member) => ({
      ...actions,
      member,
      duplicate: (counts.get(member.name) ?? 0) > 1,
    })),
    columns,
    getRowId: (row) => row.member.id,
    sorting: true,
  });
  const [only] = members;
  if (members.length === 1 && only.role === "owner" && !only.assigned.length)
    return (
      <p>
        <span className="flex items-center gap-3">
          <Avatar name={only.name} />
          <span className="min-w-0 wrap-anywhere">
            <strong>{only.name} · Owner</strong>
            <br />
            All product responsibilities inherited.
          </span>
        </span>
        <span className="mt-4 block border-t border-divider pt-4 text-muted">
          No other workspace members.
        </span>
      </p>
    );
  return <DataTable label="Product role assignments" table={table} />;
}

function MemberRoles({ member, disabled, pending, duplicate, change }: RoleRow) {
  return (
    <fieldset disabled={disabled} className="min-w-0 space-y-2">
      <legend className="sr-only">
        {member.name} · {member.role} {duplicate && <small>{member.id}</small>}
      </legend>
      {member.role === "owner" ? (
        <p>All product responsibilities inherited.</p>
      ) : member.role === "viewer" ? (
        <p>Read-only access. Any saved roles are inactive.</p>
      ) : (
        <Summary roles={member.assigned} />
      )}
      <div className="flex flex-wrap gap-3">
        {zProductRole.options.map((role) => {
          const assigned = member.assigned.includes(role);
          if (member.role !== "editor" && !assigned) return null;
          return (
            <label key={role} className="flex items-center gap-1">
              <input
                type="checkbox"
                checked={assigned}
                onChange={() => change(member.id, role, !assigned)}
              />
              {member.role !== "editor" && "Saved "}
              {labels[role][0]} {pending === member.id + role && <Spinner />}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

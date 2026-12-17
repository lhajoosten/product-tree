import { DataTable } from "@/core/table/DataTable";
import { columnsFor, useAppTable } from "@/core/table/use-app-table";
import { Button, Spinner } from "@/core/ui/Button";
import { LoadingPanel } from "@/core/components/LoadingPage";
import { useState } from "react";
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
  accountId,
  product,
  workspace,
}: {
  accountId: string;
  product: ProductSummary;
  workspace: WorkspaceSummary;
}) {
  const action = useIdentityAction();
  const [expanded, setExpanded] = useState(false);
  const roles = useProductRoles(accountId, workspace.id, product.id, workspace.role === "owner");
  const data = expanded ? roles.data : undefined;
  function toggle() {
    if (data) setExpanded(false);
    else
      void action.run(
        async () => {
          await roles.load();
          setExpanded(true);
        },
        "Could not load product roles.",
        { target: "load" },
      );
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
    <div className="px-4 pb-3 text-sm text-muted">
      <Button
        loading={action.pending === "load"}
        type="button"
        className="ml-12 font-medium text-link hover:underline"
        disabled={roles.mutation.busy || action.busy}
        aria-expanded={!!data}
        aria-label={`Product roles for ${product.name}`}
        onClick={toggle}
      >
        Product roles {data ? "−" : "+"}
      </Button>
      {action.pending === "load" && (
        <div className="mt-2">
          <LoadingPanel name="roles" message="Loading product roles…" />
        </div>
      )}
      {action.feedback && (
        <ActionFeedback
          feedback={action.feedback}
          busy={action.busy}
          verify={() => void action.verify()}
        />
      )}
      {data && (
        <div data-layout="roles" className="mt-2 space-y-3 rounded-lg bg-inset p-3 sm:p-4">
          {data.kind === "personal" && <Summary roles={data.roles} />}
          {data.kind === "directory" && (
            <RoleDirectory
              members={data.members}
              pending={action.pending}
              change={change}
              disabled={roles.mutation.busy || action.busy || action.feedback?.kind === "verify"}
            />
          )}
        </div>
      )}
    </div>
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

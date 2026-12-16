import { useQueryClient } from "@tanstack/react-query";
import type { ProductRole } from "../../../api/generated/types.gen";
import { changeGrant, readRoles } from "../../../api/productRoles";
import { productKey, defineQuery, useAppQuery, useAppMutation } from "../../../core/query/query";
import { shouldRefreshAfterFailure } from "../../identity/lib/feedback";
import { membersQuery } from "../../identity/lib/workspace-query";

type Change = { member: string; role: ProductRole; grant: boolean };

export function useProductRoles(
  account: string,
  workspace: string,
  product: string,
  owner: boolean,
) {
  const client = useQueryClient();
  const path = { workspace_id: workspace, product_id: product };
  const key = [
    ...productKey(account, workspace, product),
    "roles",
    owner ? "directory" : "personal",
  ];
  const roles = useAppQuery(
    defineQuery(key, (signal) => readRoles(path, owner, signal), Infinity),
    false,
  );
  const members = membersQuery(account, workspace).options;
  const roster = useAppQuery(members, false);
  async function load() {
    await Promise.all([
      roles.refetch({ throwOnError: true }),
      owner && client.fetchQuery({ ...members, staleTime: 15000 }),
    ]);
  }
  const mutation = useAppMutation({
    mutationKey: key,
    mutationFn: ({ member, role, grant }: Change) => changeGrant(path, member, role, grant),
    meta: {
      toast: {
        success: (_, { grant }) => (grant ? "Product role granted." : "Product role revoked."),
      },
    },
    refreshKey: key,
    refreshOnError: shouldRefreshAfterFailure,
    refresh: async () => {
      // A grant can affect the signed-in member's personal responsibilities too.
      await client.invalidateQueries({
        queryKey: [...productKey(account, workspace, product), "roles"],
        refetchType: "none",
      });
      const current = client.getQueryCache().find({ queryKey: key, exact: true });
      if (current?.getObserversCount()) await load();
    },
  });
  const result = roles.data;
  function directory() {
    if (roles.isError || !result) return undefined;
    if (result.kind === "personal") return result;
    if (roster.isError || !roster.data) return undefined;
    return {
      kind: "directory" as const,
      members: roster.data.map((member) => ({
        ...member,
        assigned: result.rows.filter((row) => row.member_id === member.id).map((row) => row.role),
      })),
    };
  }
  return { data: directory(), load, mutation };
}

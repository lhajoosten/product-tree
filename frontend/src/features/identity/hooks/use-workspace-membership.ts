import { useQueryClient } from "@tanstack/react-query";
import { useRouteRefresh } from "../../../core/query/routeRefresh";
import { ApiRequestError } from "../../../api/failure";
import { shouldRefreshAfterFailure } from "../lib/feedback";
import type { MemberSummary, Role } from "../../../api/generated/types.gen";
import { useAppMutation } from "../../../core/query/query";
import { changeMember, removeMember } from "../../../api/identity";
import { workspaceKey, membersQuery } from "../lib/workspace-query";

type Change = { member: MemberSummary; role: Role | null };

export function useWorkspaceMembership(account: string, workspace: string) {
  const client = useQueryClient();
  const refresh = useRouteRefresh();
  return useAppMutation({
    mutationKey: workspaceKey(account, workspace),
    mutationFn: ({ member, role }: Change) =>
      role === null ? removeMember(workspace, member) : changeMember(workspace, member, role),
    refreshKey: membersQuery(account, workspace).options.queryKey,
    refreshOnError: (error) =>
      (error instanceof ApiRequestError && error.code === "workspace_resource_not_found") ||
      shouldRefreshAfterFailure(error),
    refresh: async () => {
      // Clear directory and personal projections even when the new role cannot reload Members.
      await client.invalidateQueries({
        queryKey: workspaceKey(account, workspace),
        predicate: ({ queryKey }) => queryKey.at(-1) === "members" || queryKey.at(-2) === "roles",
        refetchType: "none",
      });
      await refresh();
    },
    meta: {
      toast: { success: (_, { role }) => (role === null ? "Member removed." : "Role saved.") },
    },
  });
}

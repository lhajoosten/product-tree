import { useQueryClient } from "@tanstack/react-query";
import { useRouteRefresh } from "../api/routeRefresh";
import { ApiRequestError } from "../api/failure";
import { shouldRefreshAfterFailure } from "./action";
import type { MemberSummary, Role } from "../api/generated/types.gen";
import { accountKey, routeQuery, useAppMutation } from "../api/query";
import {
  readWorkspace,
  createWorkspace,
  renameWorkspace,
  changeMember,
  removeMember,
  listMembers,
} from "../api/identity";

export function workspaceKey(account: string, workspace: string) {
  return [...accountKey(account), "workspace", workspace] as const;
}

export function membersQuery(account: string, workspace: string) {
  return routeQuery([...workspaceKey(account, workspace), "members"], (signal) =>
    listMembers(workspace, signal),
  );
}

export function workspaceQuery(account: string, workspace: string) {
  return routeQuery([...workspaceKey(account, workspace), "detail"], (signal) =>
    readWorkspace(workspace, signal),
  );
}

export function useCreateWorkspace(account: string) {
  return useAppMutation({
    mutationKey: [...accountKey(account), "new-workspace"],
    mutationFn: (name: string) => createWorkspace(name),
    meta: { toast: { success: "Workspace created." } },
  });
}

export function useRenameWorkspace(account: string, workspace: string) {
  return useAppMutation({
    mutationKey: workspaceKey(account, workspace),
    mutationFn: (name: string) => renameWorkspace(workspace, name),
    refresh: useRouteRefresh(),
    refreshKey: workspaceQuery(account, workspace).options.queryKey,
    refreshOnError: shouldRefreshAfterFailure,
    meta: { toast: { success: "Workspace renamed." } },
  });
}

type Change = { member: MemberSummary; role: Role | null };

export function useChangeMembership(account: string, workspace: string) {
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

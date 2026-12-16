import { useRouteRefresh } from "@/core/query/routeRefresh";
import { shouldRefreshAfterFailure } from "@/features/identity/lib/feedback";
import { useAppMutation } from "@/core/query/query";
import { renameWorkspace } from "@/api/identity";
import { workspaceKey, workspaceQuery } from "@/features/identity/lib/workspace-query";

export function useWorkspaceRename(account: string, workspace: string) {
  return useAppMutation({
    mutationKey: workspaceKey(account, workspace),
    mutationFn: (name: string) => renameWorkspace(workspace, name),
    refresh: useRouteRefresh(),
    refreshKey: workspaceQuery(account, workspace).options.queryKey,
    refreshOnError: shouldRefreshAfterFailure,
    meta: { toast: { success: "Workspace renamed." } },
  });
}

import { accountKey, routeQuery } from "../../../core/query/query";
import { readWorkspace, listMembers } from "../../../api/identity";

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

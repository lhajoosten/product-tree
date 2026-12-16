import { accountKey, routeQuery } from "../api/query";
import { listMembers } from "../api/identity";

export function workspaceKey(account: string, workspace: string) {
  return [...accountKey(account), "workspace", workspace] as const;
}

export function membersQuery(account: string, workspace: string) {
  return routeQuery([...workspaceKey(account, workspace), "members"], (signal) =>
    listMembers(workspace, signal),
  );
}

import { ApiRequestError } from "@/api/failure";
import { undo } from "@/api/retirement";
import { notifyUndo, notifySuccess, notifyError } from "@/core/notifications";
import { skipped, useAppMutation } from "@/core/query/query";
import { useRouteRefresh } from "@/core/query/routeRefresh";
import { workspaceKey } from "@/features/identity/lib/workspace-query";
import { productsQuery } from "../lib/product-query";
import type { MoveScope } from "../lib/moving";
import { retirementPath } from "../lib/retirement";

function rejection(reason: unknown) {
  if (!(reason instanceof ApiRequestError))
    return "Could not undo. Refresh to check the latest work.";
  switch (reason.code) {
    case "backlog_changed":
      return "Could not undo. Someone changed the order. Review the latest order.";
    case "move_changed":
      return "Could not undo. The parent or plan changed. Review the current item.";
    case "permission_denied":
      return "You no longer have permission to undo this change.";
    case "restore_parent":
      return "Restore the parent first in Archive & trash.";
    case "undo_unavailable":
      return "Undo expired or the work changed. Check Archive & trash for deleted work.";
    default:
      return "Could not undo. Check the latest work or open Archive & trash.";
  }
}

export function useUndo(scope: MoveScope) {
  const { key, path } = retirementPath(scope);
  const { accountId, workspaceId } = scope;
  const change = useAppMutation({
    mutationKey: [...key, "undo"],
    mutationFn: (token: string) => undo(path, token),
    invalidate: [
      { queryKey: key },
      { queryKey: [...workspaceKey(accountId, workspaceId), "recovery"] },
      { queryKey: productsQuery(accountId, workspaceId).options.queryKey, exact: true },
    ],
    refresh: useRouteRefresh(),
    meta: { toast: { success: "Change undone." } },
  });
  return (token: string | null, message: string) => {
    if (!token) {
      notifySuccess(message);
      return;
    }
    notifyUndo(message, () => {
      void change.run(token).then(
        (result) => {
          if (result === skipped) notifyError("Another change is in progress.");
        },
        (error: unknown) => notifyError(rejection(error)),
      );
    });
  };
}

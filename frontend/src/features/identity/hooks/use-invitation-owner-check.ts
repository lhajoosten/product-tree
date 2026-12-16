import { useQueryClient } from "@tanstack/react-query";
import { freshSession } from "@/features/identity/lib/session-query";
import { useRouter } from "@tanstack/react-router";
import { useEffect, useEffectEvent } from "react";
import { ApiRequestError } from "@/api/failure";
import { useIdentityRecovery } from "./use-identity-recovery";

export function useInvitationOwnerCheck(workspaceId: string, accountId: string, busy: boolean) {
  const client = useQueryClient();
  const router = useRouter();
  const recovery = useIdentityRecovery();
  async function check() {
    const session = await freshSession(client);
    if (
      session?.account.id === accountId &&
      session.workspaces.some((item) => item.id === workspaceId && item.role === "owner")
    )
      return true;
    if (!session) recovery?.expire();
    await router.invalidate({ sync: true });
    return false;
  }
  const refresh = useEffectEvent(async () => {
    if (busy || document.hidden) return;
    try {
      await check();
    } catch (error) {
      // Delegate failed session reads to the route's retry and error boundary.
      if (!(error instanceof ApiRequestError)) throw error;
      await router.invalidate({ sync: true });
    }
  });
  useEffect(() => {
    // Returning to a tab rechecks access without polling and extending idle sessions.
    function onReturn() {
      void refresh();
    }
    window.addEventListener("focus", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      window.removeEventListener("focus", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, []);
  return check;
}

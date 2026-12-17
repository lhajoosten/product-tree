import { useRouter } from "@tanstack/react-router";
import type { SetupStatus } from "@/api/generated/types.gen";
import { getSession } from "@/api/identity";

export function useDestination(state: SetupStatus) {
  const router = useRouter();
  return async function open(expectedAccount: string) {
    const workspaceId = state.workspace_id;
    if (workspaceId) {
      const session = await getSession();
      if (
        session?.account.id === expectedAccount &&
        session.workspaces.some((item) => item.id === workspaceId)
      ) {
        await router.navigate({
          to: "/workspaces/$workspaceId",
          params: { workspaceId },
          replace: true,
        });
        return;
      }
    }
    await router.navigate({ to: "/", replace: true });
  };
}

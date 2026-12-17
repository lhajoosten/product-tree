import { useRouter } from "@tanstack/react-router";
import type { SetupStatus } from "@/api/generated/types.gen";
import { getSession } from "@/api/identity";

export function useDestination(state: SetupStatus) {
  const router = useRouter();
  return async function open(expectedAccount: string) {
    if (state.workspace_id || state.first_owner) {
      const session = await getSession();
      const workspaceId =
        state.first_owner &&
        session?.workspaces.length === 1 &&
        session.workspaces[0]?.role === "owner"
          ? session.workspaces[0].id
          : state.workspace_id;
      if (
        workspaceId &&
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

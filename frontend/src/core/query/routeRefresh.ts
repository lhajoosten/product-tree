import { useRouter } from "@tanstack/react-router";

export function useRouteRefresh() {
  const router = useRouter();
  return async () => {
    await router.invalidate({ sync: true });
    // Router can render its error boundary while invalidate resolves.
    const failed = router.state.matches.find((match) => match.status === "error");
    if (failed) throw failed.error;
  };
}

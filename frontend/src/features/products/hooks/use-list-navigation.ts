import { useState } from "react";
import { useNavigate, useRouterState, useSearch } from "@tanstack/react-router";

const route = "/workspaces/$workspaceId_/products/$productId";
export function useListNavigation() {
  const search = useSearch({ from: route });
  const hash = useRouterState({ select: (state) => state.location.hash });
  const navigate = useNavigate({ from: "/workspaces/$workspaceId/products/$productId" });
  const [origin, setOrigin] = useState<{
    search: typeof search;
    hash: string;
    top: number;
    item: string;
  }>();
  return {
    origin,
    remember: (item: string, top: number) => {
      setOrigin({ search, hash, item, top });
    },
    clear: setOrigin,
    back: () => {
      if (origin) void navigate({ search: origin.search, hash: origin.hash, resetScroll: false });
    },
  };
}

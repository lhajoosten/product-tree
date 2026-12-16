import {
  queryOptions,
  useQuery,
  useSuspenseQuery,
  type QueryClient,
  type QueryKey,
} from "@tanstack/react-query";
import { useAppMutation, type MutationMeta } from "./mutation";
import { writeQuery } from "./optimistic-cache";

export { optimisticUpdate, writeQuery, writeQueries } from "./optimistic-cache";
export { useAppMutation, skipped, type InferMutationOptions } from "./mutation";

export function accountKey(accountId: string) {
  return ["account", accountId] as const;
}

// Only prune namespaced private data after the router commits an identity.
export function retainAccount(client: QueryClient, accountId: string | null) {
  const obsolete = (key: QueryKey | undefined) => key?.[0] === "account" && key[1] !== accountId;
  client.removeQueries({ predicate: ({ queryKey }) => obsolete(queryKey) });
  const mutations = client.getMutationCache();
  for (const mutation of mutations.getAll()) {
    if (obsolete(mutation.options.mutationKey)) mutations.remove(mutation);
  }
}

export function productKey(accountId: string, workspaceId: string, productId: string) {
  return [...accountKey(accountId), "workspace", workspaceId, "product", productId] as const;
}

export function defineQuery<T>(
  queryKey: QueryKey,
  read: (signal: AbortSignal) => Promise<T>,
  staleTime = 0,
) {
  return queryOptions({
    queryKey,
    queryFn: ({ signal }) => read(signal),
    staleTime,
    retry: false,
    networkMode: "always",
  });
}

export function useAppQuery<T>(options: ReturnType<typeof defineQuery<T>>, enabled = true) {
  return useQuery({ ...options, enabled });
}

// Loaders own access checks and freshness. Only authorized snapshots opt into
// background refresh. Failed or explicitly invalidated entries need a blocking read.
export function routeQuery<T>(queryKey: QueryKey, read: (signal: AbortSignal) => Promise<T>) {
  const options = {
    ...defineQuery(queryKey, read, Infinity),
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    refetchOnMount: false,
  };
  async function load(client: QueryClient, signal: AbortSignal, staleTime = 0) {
    signal.throwIfAborted();
    const cancel = () => void client.cancelQueries({ queryKey, exact: true });
    signal.addEventListener("abort", cancel, { once: true });
    try {
      const state = client.getQueryState(queryKey);
      const data =
        staleTime > 0 && state?.status === "success" && !state.isInvalidated
          ? await client.ensureQueryData({ ...options, staleTime, revalidateIfStale: true })
          : await client.fetchQuery({ ...options, staleTime: 0 });
      signal.throwIfAborted();
      return data;
    } finally {
      signal.removeEventListener("abort", cancel);
    }
  }
  return { options, load };
}

// A read started before the write must not satisfy the post-write refresh.
export async function invalidateSnapshot(client: QueryClient, queryKey: QueryKey) {
  const filters = { queryKey, exact: true };
  await client.cancelQueries(filters);
  await client.invalidateQueries({ ...filters, refetchType: "none" });
}

export type RouteQuery<T> = ReturnType<typeof routeQuery<T>>;

export function useRouteQuery<T>(query: RouteQuery<T>) {
  return useSuspenseQuery(query.options).data;
}

export function useRouteMutation<T, Variables, Result>(
  query: RouteQuery<T>,
  {
    write,
    optimistic,
    refresh,
    meta,
    mutationKey,
  }: {
    meta?: MutationMeta<Result, Variables>;
    mutationKey?: QueryKey;
    write: (variables: Variables) => Promise<Result>;
    optimistic?: (current: T, variables: Variables) => T;
    refresh: () => Promise<void>;
  },
) {
  const key = query.options.queryKey;
  return useAppMutation({
    mutationKey: mutationKey ?? key,
    mutationFn: write,
    meta,
    optimistic: optimistic
      ? (variables) => [writeQuery(key, (current) => optimistic(current, variables))]
      : undefined,
    refresh,
    refreshKey: key,
  });
}

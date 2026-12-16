import {
  queryOptions,
  useIsMutating,
  useMutation,
  useQueryClient,
  useSuspenseQuery,
  type QueryClient,
  type QueryKey,
} from "@tanstack/react-query";
import { notifyError, notifySuccess } from "../notifications";

// The blocking route loader owns freshness and access checks. Components subscribe
// to the same entry without a second request on mount, focus or reconnect.
export function routeQuery<T>(queryKey: QueryKey, read: (signal: AbortSignal) => Promise<T>) {
  const options = queryOptions({
    queryKey,
    queryFn: ({ signal }) => read(signal),
    staleTime: Infinity,
    retry: false,
    networkMode: "always",
  });
  async function load(client: QueryClient, signal: AbortSignal) {
    signal.throwIfAborted();
    const cancel = () => void client.cancelQueries({ queryKey, exact: true });
    signal.addEventListener("abort", cancel, { once: true });
    try {
      await client.fetchQuery({ ...options, staleTime: 0 });
      // Cancellation can resolve with the previous cached value.
      signal.throwIfAborted();
    } finally {
      signal.removeEventListener("abort", cancel);
    }
  }
  return { options, load };
}

type RouteQuery<T> = ReturnType<typeof routeQuery<T>>;

export function useRouteQuery<T>(query: RouteQuery<T>) {
  return useSuspenseQuery(query.options).data;
}

// A rollback only owns its own write, even if structural sharing preserves
// the same object reference on a later successful read.
export async function optimisticUpdate<T>(
  client: QueryClient,
  query: RouteQuery<T>,
  update: (current: T) => T,
) {
  const { queryKey } = query.options;
  await client.cancelQueries({ queryKey, exact: true });
  const previous = client.getQueryData(queryKey);
  if (previous === undefined) return undefined;
  client.setQueryData(queryKey, update(previous));
  const version = client.getQueryState(queryKey)?.dataUpdateCount;
  return () => {
    if (client.getQueryState(queryKey)?.dataUpdateCount === version) {
      client.setQueryData(queryKey, previous);
    }
  };
}

type ToastMessage<Value, Variables> =
  | string
  | ((value: Value, variables: Variables) => string | undefined);

type MutationMeta<Result, Variables> = {
  toast?: {
    success?: ToastMessage<Result, Variables>;
    error?: ToastMessage<unknown, Variables>;
  };
};

export function useRouteMutation<T, Variables, Result>(
  query: RouteQuery<T>,
  {
    write,
    optimistic,
    refresh,
    meta,
  }: {
    meta?: MutationMeta<Result, Variables>;
    write: (variables: Variables) => Promise<Result>;
    optimistic?: (current: T, variables: Variables) => T;
    refresh: () => Promise<void>;
  },
) {
  const client = useQueryClient();
  const { queryKey } = query.options;
  const filter = { mutationKey: queryKey, exact: true };
  const busy = useIsMutating(filter) > 0;
  const mutation = useMutation({
    mutationKey: queryKey,
    mutationFn: write,
    meta,
    networkMode: "always",
    onMutate: (variables) =>
      optimistic
        ? optimisticUpdate(client, query, (data) => optimistic(data, variables))
        : undefined,
    onError: (error, variables, rollback) => {
      rollback?.();
      const message = meta?.toast?.error;
      notifyError(typeof message === "function" ? message(error, variables) : message);
    },
    onSettled: refresh,
  });
  // Cover repeated clicks before React renders and moves across a remount.
  async function run(variables: Variables) {
    if (client.isMutating(filter)) return undefined;
    // Wait for settlement, including refresh. A handled conflict can resolve to false.
    const result = await mutation.mutateAsync(variables);
    const message = meta?.toast?.success;
    if (result !== false) {
      notifySuccess(typeof message === "function" ? message(result, variables) : message);
    }
    return result;
  }
  return { run, busy };
}

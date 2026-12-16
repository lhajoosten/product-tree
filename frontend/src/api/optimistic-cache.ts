import type {
  AnyDataTag,
  InferDataFromTag,
  Query,
  QueryClient,
  QueryFilters,
  QueryKey,
} from "@tanstack/react-query";

// Keep the key and its updater together even in a heterogeneous batch.
export type OptimisticWrite = {
  filters: QueryFilters;
  apply: (client: QueryClient, query: Query) => void;
};

type Update<T> = (previous: T) => T;

export function writeQuery<K extends QueryKey & AnyDataTag>(
  key: K,
  update: Update<InferDataFromTag<unknown, K>>,
): OptimisticWrite {
  return {
    filters: { queryKey: key, exact: true },
    apply(client) {
      const current = client.getQueryData(key);
      if (current !== undefined) client.setQueryData(key, update(current));
    },
  };
}

// A prefix alone cannot establish that all variants hold the same data.
export function writeQueries<T>(
  filters: QueryFilters & { queryKey: QueryKey },
  accepts: (data: unknown) => data is T,
  update: Update<NoInfer<T>>,
): OptimisticWrite {
  return {
    filters: {
      ...filters,
      predicate: (query) => accepts(query.state.data) && (filters.predicate?.(query) ?? true),
    },
    apply(client, query) {
      const data = query.state.data;
      if (accepts(data)) client.setQueryData(query.queryKey, update(data));
    },
  };
}

type Snapshot = { previous: unknown; version?: number };
const reserved = new WeakSet<Query>();

// Resolve filters once. A later sign-in may create a different entry under
// the same key. Never write into that replacement or resurrect removed data.
export function reserveWrites(client: QueryClient, writes: OptimisticWrite[]) {
  const cache = client.getQueryCache();
  const edits = writes.flatMap((write) =>
    cache
      .findAll(write.filters)
      // Let initial loads finish. An empty entry cannot be optimistically edited.
      .filter((query) => query.state.data !== undefined)
      .map((query) => ({ query, write })),
  );
  const entries = new Set(edits.map((edit) => edit.query));
  if ([...entries].some((query) => reserved.has(query))) return undefined;
  const fetching = new Set([...entries].filter((query) => query.state.fetchStatus !== "idle"));
  const snapshots = new Map<Query, Snapshot>();
  for (const query of entries) reserved.add(query);

  function apply() {
    for (const query of entries) {
      snapshots.set(query, { previous: query.state.data });
    }
    for (const { query, write } of edits) {
      if (cache.get(query.queryHash) !== query || query.state.data === undefined) continue;
      const snapshot = snapshots.get(query);
      if (!snapshot) continue;
      write.apply(client, query);
      snapshot.version = query.state.dataUpdateCount;
    }
  }

  function rollback() {
    for (const [query, snapshot] of snapshots) {
      if (
        cache.get(query.queryHash) === query &&
        query.state.dataUpdateCount === snapshot.version
      ) {
        client.setQueryData(query.queryKey, snapshot.previous);
      }
    }
  }

  return {
    apply,
    rollback,
    entries,
    cancel: () => client.cancelQueries({ predicate: (query) => entries.has(query) }),
    recover: () => client.refetchQueries({ predicate: (query) => fetching.has(query) }),
    release: () => entries.forEach((query) => reserved.delete(query)),
  };
}

export async function optimisticUpdate<K extends QueryKey & AnyDataTag>(
  client: QueryClient,
  query: { options: { queryKey: K } },
  update: Update<InferDataFromTag<unknown, K>>,
) {
  const batch = reserveWrites(client, [writeQuery(query.options.queryKey, update)]);
  if (!batch) return undefined;
  try {
    await batch.cancel();
    batch.apply();
    return batch.entries.size ? batch.rollback : undefined;
  } catch (error) {
    batch.rollback();
    await batch.recover();
    throw error;
  } finally {
    batch.release();
  }
}

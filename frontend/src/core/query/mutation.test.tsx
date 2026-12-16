import {
  QueryClient,
  QueryClientProvider,
  mutationOptions,
  type UseMutationOptions,
} from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, expectTypeOf, test, vi } from "vitest";
import {
  defineQuery,
  accountKey,
  retainAccount,
  useAppQuery,
  useAppMutation,
  skipped,
  writeQuery,
  writeQueries,
  type InferMutationOptions,
} from "./query";

function setup() {
  const client = new QueryClient();
  function wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  }
  return { client, wrapper };
}

const count = defineQuery(["counts", "a"], async () => 1, Infinity);
const other = defineQuery(["counts", "b"], async () => 2, Infinity);
const numbers = () =>
  writeQueries(
    { queryKey: ["counts"] },
    (value): value is number => typeof value === "number",
    (v) => v * 2,
  );

test("typed writes and mutation factories retain their contracts", () => {
  type Updater = Parameters<typeof writeQuery<typeof count.queryKey>>[1];
  expectTypeOf<Updater>().toEqualTypeOf<(previous: number) => number>();
  expectTypeOf<() => string>().not.toExtend<Updater>();
  const factory = (id: string) =>
    mutationOptions({
      mutationFn: async (n: number) => id + n,
      onMutate: () => ({ before: 1 }),
      onError: (_error: RangeError) => {},
    });
  const fixed = () => factory("one");
  type Expected = UseMutationOptions<string, RangeError, number, { before: number }>;
  expectTypeOf<InferMutationOptions<typeof factory>>().toEqualTypeOf<Expected>();
  expectTypeOf<InferMutationOptions<typeof fixed>>().toEqualTypeOf<Expected>();
});

test("conditional queries share reads and overlapping invalidations refresh once", async () => {
  const { client, wrapper } = setup();
  const read = vi.fn<() => Promise<number>>().mockResolvedValueOnce(1).mockResolvedValue(2);
  const options = defineQuery(["list", 1], read, Infinity);
  const { result, rerender } = renderHook(
    (enabled: boolean) => ({
      first: useAppQuery(options, enabled),
      second: useAppQuery(options, enabled),
      save: useAppMutation({
        mutationKey: ["save"],
        mutationFn: async () => 3,
        invalidate: [{ queryKey: ["list"] }, { queryKey: options.queryKey, exact: true }],
      }),
    }),
    { wrapper, initialProps: false },
  );
  expect(read).not.toHaveBeenCalled();
  rerender(true);
  await waitFor(() => expect(result.current.second.data).toBe(1));
  expect(read).toHaveBeenCalledTimes(1);
  await act(async () => {
    await result.current.save.run();
  });
  expect(read).toHaveBeenCalledTimes(2);
  expect(client.getQueryData(options.queryKey)).toBe(2);
  await waitFor(() => expect(result.current.first.data).toBe(2));
});

test("overlapping edits run in order and roll back once before failure callbacks", async () => {
  const { client, wrapper } = setup();
  client.setQueryData(count.queryKey, 1);
  client.setQueryData(other.queryKey, 2);
  client.setQueryData(["counts", "label"], "unchanged");
  const order: string[] = [];
  const failure = new Error("rejected");
  const { result } = renderHook(
    () =>
      useAppMutation({
        mutationKey: ["adjust"],
        optimistic: (amount: number) => [writeQuery(count.queryKey, (v) => v + amount), numbers()],
        onMutate: () => {
          order.push("prepare");
          return client.getQueryData(count.queryKey);
        },
        mutationFn: async (_amount: number) => {
          order.push("write");
          expect(client.getQueryData(count.queryKey)).toBe(8);
          expect(client.getQueryData(other.queryKey)).toBe(4);
          expect(client.getQueryData(["counts", "label"])).toBe("unchanged");
          throw failure;
        },
        onError: (error, _, before) => {
          order.push("error");
          expect(error).toBe(failure);
          expect(before).toBe(1);
          order.push(String(client.getQueryData(count.queryKey)));
        },
        onSettled: (_, error, variables, before) => {
          order.push("settled", String(before), String(variables), String(error === failure));
        },
        refresh: async () => {
          order.push("refresh");
          throw new Error("offline");
        },
      }),
    { wrapper },
  );
  await act(async () => {
    await expect(result.current.run(3)).rejects.toBe(failure);
  });
  expect(order).toEqual(["prepare", "write", "error", "1", "settled", "1", "3", "true", "refresh"]);
  expect(client.getQueryData(other.queryKey)).toBe(2);
  expect(client.getQueryState(count.queryKey)?.isInvalidated).toBe(true);
});

test("an updater failure restores earlier edits and resumes the cancelled read", async () => {
  const { client, wrapper } = setup();
  const read = vi
    .fn<() => Promise<number>>()
    .mockImplementationOnce(() => new Promise<number>(() => {}))
    .mockResolvedValue(9);
  const options = defineQuery(["fetching"], read);
  client.setQueryData(options.queryKey, 1);
  client.setQueryData(other.queryKey, 2);
  const pending = client.fetchQuery(options);
  const write = vi.fn<() => Promise<void>>();
  const { result } = renderHook(
    () =>
      useAppMutation({
        mutationKey: ["save"],
        mutationFn: write,
        onMutate: () => {
          expect(client.getQueryState(options.queryKey)?.fetchStatus).toBe("idle");
        },
        optimistic: () => [
          writeQuery(other.queryKey, () => 5),
          writeQuery(options.queryKey, () => {
            throw new Error("invalid edit");
          }),
        ],
      }),
    { wrapper },
  );
  await act(async () => {
    await expect(result.current.run()).rejects.toThrow("invalid edit");
  });
  await pending;
  expect(write).not.toHaveBeenCalled();
  expect(client.getQueryData(other.queryKey)).toBe(2);
  expect(client.getQueryData(options.queryKey)).toBe(9);
  expect(read).toHaveBeenCalledTimes(2);
});

test("separate mutation keys cannot overlap edits, while independent writes proceed", async () => {
  const { client, wrapper } = setup();
  client.setQueryData(count.queryKey, 1);
  client.setQueryData(other.queryKey, 2);
  let finish = () => {};
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const write = vi.fn<() => Promise<void>>();
  const { result } = renderHook(
    () => ({
      first: useAppMutation({
        mutationKey: ["one"],
        mutationFn: () => pending,
        optimistic: () => [writeQuery(count.queryKey, (v) => v + 1)],
      }),
      conflict: useAppMutation({
        mutationKey: ["two"],
        mutationFn: write,
        optimistic: () => [numbers()],
      }),
      independent: useAppMutation({
        mutationKey: ["three"],
        mutationFn: async () => 10,
        optimistic: () => [writeQuery(other.queryKey, (v) => v + 1)],
      }),
    }),
    { wrapper },
  );
  const save = result.current.first.run();
  await waitFor(() => expect(client.getQueryData(count.queryKey)).toBe(2));
  await act(async () => {
    await expect(result.current.first.run()).resolves.toBe(skipped);
    await expect(result.current.conflict.run()).resolves.toBe(skipped);
    await expect(result.current.independent.run()).resolves.toBe(10);
    finish();
    await expect(save).resolves.toBeUndefined();
  });
  expect(write).not.toHaveBeenCalled();
  expect(client.getQueryData(other.queryKey)).toBe(3);
});

test("authoritative responses seed the cache, preserving caller context and exact invalidation", async () => {
  const { client, wrapper } = setup();
  client.setQueryData(other.queryKey, 2);
  const child = [...other.queryKey, "details"];
  client.setQueryData(child, 10);
  const settled = vi.fn<() => void>();
  const { result } = renderHook(
    () =>
      useAppMutation({
        mutationKey: ["save"],
        mutationFn: async (n: number) => n + 1,
        onMutate: (n) => ({ input: n }),
        onSuccess: (data, _, context) => {
          if (context?.input === 3) client.setQueryData(count.queryKey, data);
        },
        onSettled: settled,
        invalidate: [{ queryKey: other.queryKey, exact: true }],
      }),
    { wrapper },
  );
  await act(async () => {
    await result.current.run(3);
  });
  expect(settled).toHaveBeenCalledTimes(1);
  expect(client.getQueryData(count.queryKey)).toBe(4);
  expect(client.getQueryState(count.queryKey)?.isInvalidated).toBe(false);
  expect(client.getQueryState(other.queryKey)?.isInvalidated).toBe(true);
  expect(client.getQueryState(child)?.isInvalidated).toBe(false);
});

test("a failed preparation leaves a disabled empty entry untouched and sends no write", async () => {
  const { client, wrapper } = setup();
  const write = vi.fn<() => Promise<void>>();
  const read = vi.fn<() => Promise<number>>().mockResolvedValue(1);
  const empty = defineQuery(["empty"], read);
  const { result } = renderHook(
    () => ({
      query: useAppQuery(empty, false),
      save: useAppMutation({
        mutationKey: ["prepare"],
        mutationFn: write,
        optimistic: () => [writeQuery(empty.queryKey, (v) => v + 1)],
        onMutate: () => {
          throw new Error("could not prepare");
        },
      }),
    }),
    { wrapper },
  );
  await act(async () => {
    await expect(result.current.save.run()).rejects.toThrow("could not prepare");
  });
  expect(write).not.toHaveBeenCalled();
  expect(read).not.toHaveBeenCalled();
  expect(client.getQueryData(empty.queryKey)).toBeUndefined();
});

test("clearing private data leaves the current account and public data alone", () => {
  const { client } = setup();
  const first = [...accountKey("a"), "list"];
  const second = [...accountKey("b"), "list"];
  client.setQueryData(first, 1);
  client.setQueryData(second, 2);
  client.setQueryData(["public"], 3);
  const cache = client.getMutationCache();
  cache.build(client, { mutationKey: first });
  const active = cache.build(client, { mutationKey: second });
  retainAccount(client, "b");
  expect(cache.getAll()).toEqual([active]);
  expect(client.getQueryData(first)).toBeUndefined();
  expect(client.getQueryData(second)).toBe(2);
  retainAccount(client, null);
  expect(cache.getAll()).toHaveLength(0);
  expect(client.getQueryData(second)).toBeUndefined();
  expect(client.getQueryData(["public"])).toBe(3);
});

test("rechecks conflicts and leaves authentication failures to recovery", async () => {
  const { wrapper } = setup();
  const refresh = vi.fn<() => Promise<void>>(async () => {});
  const { result } = renderHook(
    () =>
      useAppMutation({
        mutationKey: ["workspace", "membership"],
        mutationFn: async (error: Error) => {
          throw error;
        },
        refresh,
        refreshOnError: (error) => error instanceof RangeError,
      }),
    { wrapper },
  );
  const denied = new Error("access");
  const conflict = new RangeError("conflict");
  await act(async () => {
    await expect(result.current.run(denied)).rejects.toBe(denied);
    expect(refresh).not.toHaveBeenCalled();
    await expect(result.current.run(conflict)).rejects.toBe(conflict);
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, expectTypeOf, test, vi } from "vitest";

import { optimisticUpdate, routeQuery, useRouteMutation, useRouteQuery } from "./query";
import { treeQuery } from "../products/treeQuery";

test("a route rechecks fresh data, shares the result with subscribers and forwards cancellation", async () => {
  const client = new QueryClient();
  const read = vi.fn<(signal: AbortSignal) => Promise<number>>(async () => 1);
  const query = routeQuery(["count"], read);
  const controller = new AbortController();
  await query.load(client, controller.signal);
  const { result } = renderHook(() => useRouteQuery(query), {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  expectTypeOf(result.current).toEqualTypeOf<number>();
  expect(result.current).toBe(1);
  expect(read).toHaveBeenCalledTimes(1);
  read.mockImplementationOnce(() => new Promise<number>(() => {}));
  const pending = query.load(client, controller.signal);
  controller.abort();
  await expect(pending).rejects.toBe(controller.signal.reason);
  expect(read.mock.calls[1][0].aborted).toBe(true);
  expect(client.getQueryData(query.options.queryKey)).toBe(1);
});

test("tree entries are isolated by account, workspace and product", () => {
  const client = new QueryClient();
  const key = treeQuery("a", "w", "p").options.queryKey;
  client.setQueryData(key, {
    background: "blank",
    icon: "leaf",
    releases: [],
    epics: [],
    features: [],
    pbis: [],
    sprints: [],
  });
  for (const other of [
    treeQuery("b", "w", "p"),
    treeQuery("a", "x", "p"),
    treeQuery("a", "w", "q"),
  ]) {
    expect(client.getQueryData(other.options.queryKey)).toBeUndefined();
  }
});

test("a late rollback preserves a newer confirmed value even when structurally equal", async () => {
  const client = new QueryClient();
  const query = routeQuery(["count"], async () => ({ count: 2 }));
  client.setQueryData(query.options.queryKey, { count: 1 });
  const rollback = await optimisticUpdate(client, query, () => ({ count: 2 }));
  await query.load(client, new AbortController().signal);
  rollback?.();
  expect(client.getQueryData(query.options.queryKey)).toEqual({ count: 2 });
});

test("a rejected optimistic write restores the previous value before refresh and blocks duplicate writes", async () => {
  const client = new QueryClient();
  const query = routeQuery(["count"], async () => 1);
  const key = query.options.queryKey;
  client.setQueryData(key, 1);
  const failure = new Error("conflict");
  let rejectWrite: (reason: Error) => void = () => {};
  const pending = new Promise<void>((_, reject) => {
    rejectWrite = reject;
  });
  const write = vi.fn<(delta: number) => Promise<void>>(() => pending);
  const refresh = vi.fn<() => Promise<void>>(async () => {
    expect(client.getQueryData(key)).toBe(1);
  });
  const { result } = renderHook(
    () => useRouteMutation(query, { write, optimistic: (value, delta) => value + delta, refresh }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  const save = result.current.run(2);
  await result.current.run(3);
  await waitFor(() => expect(client.getQueryData(key)).toBe(3));
  expect(write).toHaveBeenCalledTimes(1);
  await act(async () => {
    rejectWrite(failure);
    await expect(save).rejects.toBe(failure);
  });
  expect(refresh).toHaveBeenCalledTimes(1);
});

import { toast } from "sonner";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, renderHook, waitFor, fireEvent } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, expectTypeOf, test, vi } from "vitest";
import {
  invalidateSnapshot,
  optimisticUpdate,
  routeQuery,
  useRouteMutation,
  useRouteQuery,
} from "./query";
import { treeQuery } from "@/features/products/lib/tree-query";

afterEach(() => {
  vi.restoreAllMocks();
});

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

test("snapshot reuse respects expiry, explicit invalidation and forced reads", async () => {
  const client = new QueryClient();
  const read = vi.fn<() => Promise<number>>(async () => 1);
  const query = routeQuery(["snapshot"], read);
  const signal = new AbortController().signal;
  await query.load(client, signal, 15000);
  await query.load(client, signal, 15000);
  expect(read).toHaveBeenCalledTimes(1);
  await client.invalidateQueries({ queryKey: query.options.queryKey });
  await query.load(client, signal, 15000);
  expect(read).toHaveBeenCalledTimes(2);
  client.setQueryData(query.options.queryKey, 1, { updatedAt: Date.now() - 16000 });
  await query.load(client, signal, 15000);
  expect(read).toHaveBeenCalledTimes(3);
  await query.load(client, signal);
  expect(read).toHaveBeenCalledTimes(4);
});

test("a write cancels an older background read and waits for authoritative data", async () => {
  const client = new QueryClient();
  const read = vi.fn<(signal: AbortSignal) => Promise<number>>(async () => 3);
  const query = routeQuery(["snapshot"], read);
  const key = query.options.queryKey;
  const signal = new AbortController().signal;
  client.setQueryData(key, 1, { updatedAt: Date.now() - 16000 });
  read.mockImplementationOnce(() => new Promise<number>(() => {}));
  expect(await query.load(client, signal, 15000)).toBe(1);
  expect(read).toHaveBeenCalledTimes(1);
  await invalidateSnapshot(client, key);
  expect(read.mock.calls[0][0].aborted).toBe(true);
  expect(await query.load(client, signal, 15000)).toBe(3);
  expect(read).toHaveBeenCalledTimes(2);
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
  const errorToast = vi.spyOn(toast, "error").mockReturnValue("notice");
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
    () =>
      useRouteMutation(query, {
        write,
        optimistic: (value, delta) => value + delta,
        refresh,
        meta: { toast: { error: "Could not save." } },
      }),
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
  expect(errorToast).toHaveBeenCalledExactlyOnceWith("Could not save.");
});

test("mutation metadata announces a confirmed result only once after refresh", async () => {
  const success = vi.spyOn(toast, "success").mockReturnValue("notice");
  const client = new QueryClient();
  const query = routeQuery(["count"], async () => 1);
  const { result } = renderHook(
    () =>
      useRouteMutation(query, {
        write: async (delta: number) => ({ total: 1 + delta }),
        refresh: async () => {
          expect(success).not.toHaveBeenCalled();
        },
        meta: { toast: { success: (saved, delta) => `Added ${delta}, total ${saved.total}` } },
      }),
    {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  await act(async () => {
    const save = result.current.run(2);
    await result.current.run(4);
    await expect(save).resolves.toEqual({ total: 3 });
  });
  expect(success).toHaveBeenCalledExactlyOnceWith("Added 2, total 3", {
    id: "save-confirmation",
    duration: 2500,
  });
});

test("unconfirmed and rejected writes stay silent without an error message", async () => {
  const errorToast = vi.spyOn(toast, "error").mockReturnValue("notice");
  const success = vi.spyOn(toast, "success").mockReturnValue("notice");
  const client = new QueryClient();
  const query = routeQuery(["count"], async () => 1);
  const { result } = renderHook(
    () =>
      useRouteMutation(query, {
        write: async (reject: boolean) => {
          if (reject) throw new Error("conflict");
          return false;
        },
        refresh: async () => {},
        meta: { toast: { success: "Saved" } },
      }),
    {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  await act(async () => {
    await expect(result.current.run(false)).resolves.toBe(false);
    await expect(result.current.run(true)).rejects.toThrow("conflict");
  });
  expect(success).not.toHaveBeenCalled();
  expect(errorToast).not.toHaveBeenCalled();
});

test("error formatting receives the rejection and variables and can suppress feedback", async () => {
  const success = vi.spyOn(toast, "success").mockReturnValue("notice");
  const errorToast = vi.spyOn(toast, "error").mockReturnValue("notice");
  const client = new QueryClient();
  const query = routeQuery(["count"], async () => 1);
  const conflict = new Error("conflict");
  const { result } = renderHook(
    () =>
      useRouteMutation(query, {
        write: async (delta: number) => {
          if (delta < 0) throw conflict;
          if (delta > 0) throw new Error("handled inline");
          return false;
        },
        refresh: async () => {},
        meta: {
          toast: {
            success: "Saved",
            error: (error, delta) =>
              error === conflict ? `Cannot subtract ${Math.abs(delta)}.` : undefined,
          },
        },
      }),
    {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  await act(async () => {
    await expect(result.current.run(-2)).rejects.toBe(conflict);
    await expect(result.current.run(1)).rejects.toThrow("handled inline");
    await expect(result.current.run(0)).resolves.toBe(false);
  });
  expect(errorToast).toHaveBeenCalledExactlyOnceWith("Cannot subtract 2.");
  expect(success).not.toHaveBeenCalled();
});

test("a refreshed entry under the same key survives an old session rollback", async () => {
  const client = new QueryClient();
  const query = routeQuery(["count"], async () => 1);
  const key = query.options.queryKey;
  client.setQueryData(key, 1);
  const rollback = await optimisticUpdate(client, query, () => 2);
  client.clear();
  client.setQueryData(key, 3);
  client.setQueryData(key, 4);
  rollback?.();
  expect(client.getQueryData(key)).toBe(4);
});

test("a refresh failure preserves the save and offers a read-only retry", async () => {
  const client = new QueryClient();
  const query = routeQuery(["count"], async () => 1);
  const key = query.options.queryKey;
  client.setQueryData(key, 1);
  const write = vi.fn<(delta: number) => Promise<number>>(async (delta) => delta + 1);
  const refresh = vi
    .fn<() => Promise<void>>(async () => {
      client.setQueryData(key, 4);
    })
    .mockRejectedValueOnce(new Error("offline"));
  const warning = vi.spyOn(toast, "warning").mockReturnValue("notice");
  const success = vi.spyOn(toast, "success").mockReturnValue("notice");
  const failure = vi.spyOn(toast, "error").mockReturnValue("notice");
  const { result } = renderHook(
    () =>
      useRouteMutation(query, {
        write,
        optimistic: (value, delta) => value + delta,
        refresh,
        meta: { toast: { success: "Saved", error: "Rejected" } },
      }),
    {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  await act(async () => {
    await expect(result.current.run(2)).resolves.toBe(3);
  });
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(client.getQueryData(key)).toBe(3);
  expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  expect(warning).toHaveBeenCalledTimes(1);
  expect(success).not.toHaveBeenCalled();
  expect(failure).not.toHaveBeenCalled();
  const action = warning.mock.calls[0][1]?.action;
  if (!action || typeof action !== "object" || !("onClick" in action))
    throw new Error("Missing retry");
  const retry = render(<button onClick={action.onClick}>Retry</button>);
  fireEvent.click(retry.getByRole("button"));
  expect(client.getQueryData(key)).toBe(4);
  expect(write).toHaveBeenCalledTimes(1);
  expect(refresh).toHaveBeenCalledTimes(2);
});

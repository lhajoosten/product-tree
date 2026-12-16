import { QueryClient } from "@tanstack/react-query";
import { expect, test, vi } from "vitest";
import { getSession } from "../../../api/identity";
import { freshSession } from "./session-query";

vi.mock("../../../api/identity", () => ({ getSession: vi.fn<typeof getSession>() }));

test("an explicit check cannot reuse an older in-flight session", async () => {
  const client = new QueryClient();
  let finish = () => {};
  const older = new Promise<null>((resolve) => {
    finish = () => resolve(null);
  });
  const expired = new Error("expired");
  vi.mocked(getSession).mockReturnValueOnce(older).mockRejectedValueOnce(expired);
  const focus = freshSession(client);
  const action = freshSession(client);
  expect(getSession).toHaveBeenCalledTimes(2);
  await expect(action).rejects.toBe(expired);
  expect(client.getQueryCache().getAll()).toHaveLength(1);
  finish();
  await expect(focus).resolves.toBeNull();
  expect(client.getQueryCache().getAll()).toHaveLength(0);
});

test("aborting a protected navigation cancels the session transport", async () => {
  const client = new QueryClient();
  const controller = new AbortController();
  vi.mocked(getSession).mockImplementationOnce(
    async (signal) =>
      new Promise((_, reject) => {
        signal?.addEventListener("abort", () => reject(signal.reason));
      }),
  );
  const pending = freshSession(client, controller.signal);
  const signal = vi.mocked(getSession).mock.calls.at(-1)?.[0];
  controller.abort();
  await expect(pending).rejects.toBeDefined();
  expect(signal?.aborted).toBe(true);
  expect(client.getQueryCache().getAll()).toHaveLength(0);
});

// @vitest-environment node
import { afterEach, expect, test, vi } from "vitest";
import { captureQueue } from "./watchBones";
import { affectedViews, captureViews } from "./layouts";

afterEach(() => {
  vi.useRealTimers();
});

test("coalesces repeated saves and serializes edits during capture", async () => {
  vi.useFakeTimers();
  let finish: () => void = () => {};
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const capture = vi
    .fn<(files: string[]) => Promise<void>>()
    .mockResolvedValue(undefined)
    .mockReturnValueOnce(pending);
  const queue = captureQueue(capture, vi.fn<(error: unknown) => void>());
  queue.add("first");
  await vi.advanceTimersByTimeAsync(400);
  queue.add("first");
  queue.add("second");
  await vi.advanceTimersByTimeAsync(400);
  expect(capture).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(100);
  expect(capture).toHaveBeenCalledWith(["first", "second"]);
  queue.add("third");
  await vi.advanceTimersByTimeAsync(1000);
  expect(capture).toHaveBeenCalledTimes(1);
  finish();
  await vi.advanceTimersByTimeAsync(600);
  expect(capture).toHaveBeenLastCalledWith(["third"]);
});

test("recovers a failed batch with a full capture on the next save", async () => {
  vi.useFakeTimers();
  const failure = new Error("Incomplete edit");
  const capture = vi
    .fn<(files: string[]) => Promise<void>>()
    .mockResolvedValue(undefined)
    .mockRejectedValueOnce(failure);
  const report = vi.fn<(error: unknown) => void>();
  const queue = captureQueue(capture, report);
  queue.add("first");
  await vi.advanceTimersByTimeAsync(1000);
  expect(report).toHaveBeenCalledWith(failure);
  queue.add("second");
  await vi.advanceTimersByTimeAsync(500);
  expect(capture).toHaveBeenLastCalledWith([]);
});

test("narrows leaf edits and includes all views for shared or unfamiliar changes", () => {
  const views = captureViews("sample");
  expect(
    affectedViews(views, ["features/products/components/PbiList.tsx"]).map((view) => view.name),
  ).toEqual(["releases", "backlog", "sprint"]);
  expect(affectedViews(views, ["features/products/components/PbiList.tsx", "index.css"])).toEqual(
    views,
  );
  expect(affectedViews(views, [])).toEqual(views);
});

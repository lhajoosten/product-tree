import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { ResizableInspector } from "./ResizableInspector";

function openPanel() {
  const ref = createRef<HTMLDialogElement>();
  const onDismiss = vi.fn<() => void>();
  const view = render(
    <ResizableInspector ref={ref} onDismiss={onDismiss}>
      <h2 id="inspected-title">Retry a failed card payment</h2>
      <textarea defaultValue="Keep my draft" />
    </ResizableInspector>,
  );
  ref.current?.setAttribute("open", "");
  const dialog = screen.getByRole("dialog");
  const handle = screen.getByRole("slider", { name: "Inspector width" });
  return { ...view, dialog, handle, onDismiss };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

test("resizes from the left edge, clamps to the viewport and keeps the open draft", async () => {
  vi.stubGlobal("innerWidth", 1440);
  const user = userEvent.setup();
  const { handle, dialog, onDismiss, unmount } = openPanel();
  expect(handle).toHaveAttribute("aria-controls", dialog.id);
  expect(handle).toHaveAttribute("aria-valuetext", "410 pixels");
  const draft = screen.getByRole("textbox");
  await user.type(draft, " intact");
  dialog.scrollTop = 137;
  handle.focus();
  await user.keyboard("{ArrowLeft}");
  expect(dialog).toHaveStyle({ width: "430px" });
  await user.keyboard("{Home}{ArrowRight}");
  expect(dialog).toHaveStyle({ width: "345px" });
  await user.keyboard("{End}{ArrowLeft}");
  expect(dialog).toHaveStyle({ width: "600px" });
  vi.stubGlobal("innerWidth", 800);
  fireEvent.resize(window);
  expect(handle).toHaveAttribute("max", "480");
  expect(dialog).toHaveStyle({ width: "480px" });
  expect(handle).toHaveFocus();
  expect(dialog.scrollTop).toBe(137);
  expect(draft).toHaveValue("Keep my draft intact");
  expect(onDismiss).not.toHaveBeenCalled();
  unmount();
  vi.stubGlobal("innerWidth", 1440);
  const next = openPanel();
  expect(next.dialog).toHaveStyle({ width: "600px" });
  next.handle.focus();
  await user.keyboard("{Enter}");
  expect(next.dialog).toHaveStyle({ width: "410px" });
});

test("tracks only the captured pointer until release, cancellation or lost capture", () => {
  vi.stubGlobal("innerWidth", 1024);
  const { handle, dialog } = openPanel();
  const capture = vi.spyOn(handle, "setPointerCapture").mockImplementation(() => {});
  for (const stop of [fireEvent.pointerUp, fireEvent.pointerCancel, fireEvent.lostPointerCapture]) {
    const pointer = { pointerId: 7, button: 0 };
    fireEvent.pointerDown(handle, { ...pointer, clientX: 665 });
    expect(capture).toHaveBeenCalledWith(7);
    expect(handle).toHaveFocus();
    fireEvent.pointerMove(handle, { pointerId: 9, clientX: 510 });
    expect(dialog).toHaveStyle({ width: "365px" });
    fireEvent.pointerMove(handle, { ...pointer, clientX: 605 });
    expect(dialog).toHaveStyle({ width: "425px" });
    stop(handle, pointer);
    fireEvent.pointerMove(handle, { ...pointer, clientX: 555 });
    expect(dialog).toHaveStyle({ width: "425px" });
    fireEvent.doubleClick(handle);
    expect(dialog).toHaveStyle({ width: "365px" });
  }
});

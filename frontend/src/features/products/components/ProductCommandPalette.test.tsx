import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import type { ProductCommand } from "../lib/product-commands";
import { CommandPalette } from "./ProductCommandPalette";

// JSDOM exposes HTMLDialogElement without its presentation methods.
beforeAll(() => {
  Object.assign(HTMLElement.prototype, { scrollIntoView: vi.fn<() => void>() });
  Object.assign(HTMLDialogElement.prototype, {
    showModal(this: HTMLDialogElement) {
      this.open = true;
    },
    close(this: HTMLDialogElement) {
      this.open = false;
    },
  });
});
afterAll(() => {
  Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
  Reflect.deleteProperty(HTMLDialogElement.prototype, "close");
});

const tree = {
  features: [{ id: "feature", name: "Release evidence" }],
  pbis: [
    {
      id: "01812233-0000-7000-8000-1111111ab123",
      name: "Attach verification logs",
      feature_id: "feature",
      release_id: "winter",
    },
    {
      id: "01812233-0000-7000-8000-2222222ab123",
      name: "Review deployment checks",
      feature_id: "feature",
      release_id: null,
    },
  ],
};

test("a shortcut opens the focused combobox, arrows select views, Escape restores the opener", async () => {
  const choose = vi.fn<(command: ProductCommand) => void>();
  const user = userEvent.setup();
  render(
    <>
      <button type="button">Explorer</button>
      <CommandPalette tree={tree} choose={choose} />
    </>,
  );
  const origin = screen.getByRole("button", { name: "Explorer" });
  origin.focus();
  await user.keyboard("{Control>}k{/Control}");
  const search = screen.getByRole("combobox");
  expect(search).toHaveFocus();
  await user.keyboard("{ArrowDown}");
  const backlog = screen.getByRole("option", { name: "Backlog", selected: true });
  expect(search).toHaveAttribute("aria-activedescendant", backlog.id);
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(origin).toHaveFocus();
  expect(choose).not.toHaveBeenCalled();
  await user.keyboard("{Meta>}k{/Meta}{ArrowUp}{Enter}");
  expect(choose).toHaveBeenCalledWith(expect.objectContaining({ view: "settings" }));
});

test("searches titles, features and collision-safe references, and never opens an empty result", async () => {
  const choose = vi.fn<(command: ProductCommand) => void>();
  const user = userEvent.setup();
  render(<CommandPalette tree={tree} choose={choose} />);
  const button = screen.getByRole("button", { name: "Find work and commands" });
  await user.click(button);
  await user.keyboard("unknown{ArrowDown}{Enter}");
  expect(screen.getByRole("status")).toHaveTextContent("No matches");
  expect(choose).not.toHaveBeenCalled();
  const search = screen.getByRole("combobox");
  await user.clear(search);
  await user.keyboard("evidence LOGS");
  expect(screen.getByRole("option", { selected: true })).toHaveTextContent("P-111AB123");
  await user.clear(search);
  await user.keyboard("p-222ab123{Enter}");
  expect(choose).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ item: tree.pbis[1] }));
  expect(button).toHaveFocus();
  await user.click(button);
  expect(screen.getByRole("combobox")).toHaveValue("");
  await user.click(screen.getByRole("option", { name: "Sprints" }));
  expect(choose).toHaveBeenLastCalledWith(expect.objectContaining({ view: "sprint" }));
});

test("leaves shortcuts with text editors and respects already handled events", () => {
  const { unmount } = render(
    <>
      <textarea aria-label="Specification" />
      <CommandPalette tree={tree} choose={vi.fn<(command: ProductCommand) => void>()} />
    </>,
  );
  const keys = { key: "k", ctrlKey: true };
  expect(fireEvent.keyDown(screen.getByRole("textbox"), keys)).toBe(true);
  expect(fireEvent.keyDown(document, { ...keys, shiftKey: true })).toBe(true);
  expect(fireEvent.keyDown(document, { ...keys, isComposing: true })).toBe(true);
  const event = new KeyboardEvent("keydown", { ...keys, bubbles: true, cancelable: true });
  event.preventDefault();
  fireEvent(document, event);
  expect(screen.queryByRole("dialog")).toBeNull();
  unmount();
  expect(fireEvent.keyDown(document, keys)).toBe(true);
});

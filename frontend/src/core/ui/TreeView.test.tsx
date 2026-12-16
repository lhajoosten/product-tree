import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import { TreeView, type TreeViewItemConnector } from "./TreeView";

type Folder = { path: string; files?: readonly Folder[] };
const connect: TreeViewItemConnector<Folder> = (folder) => ({
  key: folder.path,
  label: folder.path.split("/").at(-1) ?? folder.path,
  children: folder.files ?? [],
});
test("distinguishes repeated names and keeps expansion controlled by the caller", async () => {
  const user = userEvent.setup();
  const props = {
    items: ["a", "b"].map((path) => ({ path, files: [{ path: path + "/Notes" }] })),
    connectItem: connect,
    activeKey: "b/Notes",
    expandedKeys: new Set(["b"]),
    onToggle: vi.fn<(key: string) => void>(),
    onSelect: vi.fn<(key: string) => void>(),
  };
  const { rerender } = render(<TreeView {...props} />);
  const toggle = screen.getByRole("button", { name: "Expand a" });
  toggle.focus();
  await user.keyboard("{Enter}");
  expect(props.onToggle).toHaveBeenCalledWith("a");
  expect(props.onSelect).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Notes" })).toHaveAttribute("aria-current", "true");
  rerender(<TreeView {...props} expandedKeys={new Set(["a", "b"])} />);
  expect(toggle).toHaveFocus();
  const [first, second] = screen.getAllByRole("button", { name: "Notes" });
  expect(first).not.toHaveAttribute("aria-current");
  expect(second).toHaveAttribute("aria-current", "true");
  await user.click(first);
  expect(props.onSelect).toHaveBeenCalledWith("a/Notes");
  expect(props.onToggle).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("button", { name: /Expand Notes/ })).toBeNull();
});

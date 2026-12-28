import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, test, vi } from "vitest";
import type { Draft, TreeSnapshot, Role } from "@/api/generated/types.gen";
import { assignSprint, readTree, reschedulePbi, transferSprint } from "@/api/tree";
import { useBatchPlanning } from "../hooks/use-batch-planning";
import { type Change, applyChanges, previewChanges, writeChange } from "../lib/batch-planning";

vi.mock("@/api/tree", () => ({
  assignSprint: vi.fn<typeof assignSprint>(),
  transferSprint: vi.fn<typeof transferSprint>(),
  reschedulePbi: vi.fn<typeof reschedulePbi>(),
  readTree: vi.fn<typeof readTree>(),
}));
vi.mock("../hooks/use-tree-write", () => ({
  useTreeWrite: () => ({ mutationKey: ["tree"] }),
}));
vi.mock("@/features/identity/hooks/use-identity-action", () => ({
  useIdentityAction: () => ({ busy: false, run: (execute: () => Promise<void>) => execute() }),
}));

const sprint = { id: "next", name: "Delivery", kind: "sprint" } as const;
const tree: Awaited<ReturnType<typeof readTree>> = {
  icon: "chef",
  background: "mountains",
  releases: [
    { id: "spring", name: "Spring", version: 0 },
    { id: "summer", name: "Summer", version: 0 },
  ],
  epics: [{ id: "e", name: "Orders", release_ids: [] }],
  features: [{ id: "f", name: "Checkout", epic_id: "e", release_ids: [] }],
  pbis: [
    {
      id: "card",
      name: "Card",
      stage: "draft",
      estimate_rule: "optional",
      release_id: "spring",
      feature_id: "f",
      priority: 3,
      estimate_minutes: 30,
    },
    {
      id: "invoice",
      name: "Invoice",
      stage: "draft",
      estimate_rule: "optional",
      release_id: null,
      feature_id: "f",
      priority: 2,
    },
    {
      id: "cash",
      name: "Cash",
      stage: "draft",
      release_id: null,
      feature_id: "f",
      priority: 1,
      estimate_rule: "before_planning",
    },
  ],
  sprints: [
    { id: "now", name: "Beta", pbi_ids: ["card"], version: 0, state: "planned" },
    { id: sprint.id, name: sprint.name, pbi_ids: [], version: 0, state: "planned" },
  ],
};

function Backlog({
  access = "editor",
  items = tree.pbis,
  scope = "product",
}: {
  access?: Role;
  items?: Draft[];
  scope?: string;
}) {
  const batch = useBatchPlanning({
    accountId: "account",
    workspace: { id: "w", name: "Store", role: access },
    productId: "p",
    items,
    tree,
    busy: false,
    scopeKey: scope,
  });
  return (
    <>
      {batch.trigger}
      {batch.controls}
      {items.map((item) => (
        <div key={item.id}>{batch.checkbox(item)}</div>
      ))}
    </>
  );
}

function setup() {
  const client = new QueryClient();
  return render(<Backlog />, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(readTree).mockResolvedValue(tree);
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});

test("viewers cannot select, hidden IDs stay removed and switching scope drops selection", async () => {
  const user = userEvent.setup();
  const { rerender } = setup();
  await user.tab();
  await user.keyboard("{Enter}{Tab}{Tab}[Space]");
  expect(screen.getByText("1 selected")).toBeVisible();
  rerender(<Backlog items={tree.pbis.slice(1)} />);
  rerender(<Backlog />);
  expect(screen.getByText("0 selected")).toBeVisible();
  await user.click(screen.getByLabelText("Select Card"));
  rerender(<Backlog scope="other" />);
  expect(screen.queryByRole("checkbox")).toBeNull();
  rerender(<Backlog access="viewer" />);
  expect(screen.queryByRole("button")).toBeNull();
  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(assignSprint).not.toHaveBeenCalled();
  expect(transferSprint).not.toHaveBeenCalled();
  expect(reschedulePbi).not.toHaveBeenCalled();
});

async function preview(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Select PBIs" }));
  for (const item of tree.pbis) await user.click(screen.getByLabelText("Select " + item.name));
  await user.click(screen.getByRole("button", { name: "Edit planning" }));
  const dialog = within(screen.getByRole("dialog"));
  await user.selectOptions(dialog.getByLabelText("Destination sprint"), sprint.id);
  return dialog;
}

test("cancel previews the current assignment and estimate conflict without writing", async () => {
  const user = userEvent.setup();
  setup();
  const dialog = await preview(user);
  expect(dialog.getByText("Beta → Delivery")).toBeVisible();
  expect(dialog.getByText(/Estimate required/)).toBeVisible();
  await user.selectOptions(dialog.getByLabelText("Change"), "release");
  await user.selectOptions(dialog.getByLabelText("Destination release"), "summer");
  expect(dialog.getByText("Spring → Summer")).toBeVisible();
  await user.click(dialog.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(readTree).not.toHaveBeenCalled();
  expect(assignSprint).not.toHaveBeenCalled();
  expect(transferSprint).not.toHaveBeenCalled();
  expect(reschedulePbi).not.toHaveBeenCalled();
});

test("a partial failure refreshes and retries only a failed add, preserving rank, membership and hierarchy", async () => {
  const user = userEvent.setup();
  const before = structuredClone(tree);
  vi.mocked(assignSprint).mockRejectedValueOnce(new Error("network"));
  setup();
  const dialog = await preview(user);
  await user.click(dialog.getByRole("button", { name: "Apply (2)" }));
  await dialog.findByText("1 saved");
  expect(transferSprint).toHaveBeenCalledWith("w", "p", "card", {
    source_id: "now",
    destination_id: "next",
  });
  expect(assignSprint).toHaveBeenCalledWith("w", "p", "invoice", {
    sprint_id: "next",
    included: true,
  });
  expect(readTree).toHaveBeenCalledTimes(2);
  await user.click(dialog.getByRole("button", { name: "Retry failed (1)" }));
  await dialog.findByText("2 saved");
  expect(readTree).toHaveBeenCalledTimes(3);
  expect(assignSprint).toHaveBeenCalledTimes(2);
  expect(transferSprint).toHaveBeenCalledTimes(1);
  expect(reschedulePbi).not.toHaveBeenCalled();
  expect(tree).toEqual(before);
  await user.click(dialog.getByRole("button", { name: "Done" }));
  expect(screen.getByRole("button", { name: "Select PBIs" })).toHaveFocus();
});

test("release uses expected assignment, ignores newly hidden PBIs and detects a changed estimate", async () => {
  const target = { id: "summer", name: "Summer", kind: "release" } as const;
  const rows = previewChanges(tree, tree.pbis, target);
  const updated = tree.pbis.map((p) => (p.id === "invoice" ? { ...p, estimate_minutes: 45 } : p));
  const report = vi.fn<(rows: Change[]) => void>();
  await applyChanges(rows, target, {
    read: async () => ({ ...tree, pbis: updated }),
    write: (row) => writeChange("w", "p", row, target),
    visible: (id) => id !== "cash",
    report,
  });
  expect(reschedulePbi).toHaveBeenCalledExactlyOnceWith("w", "p", "card", {
    expected_release_id: "spring",
    release_id: "summer",
  });
  expect(report).toHaveBeenLastCalledWith([
    expect.objectContaining({ status: "saved" }),
    expect.objectContaining({ message: "Estimate changed to 45 min" }),
    expect.objectContaining({ message: "Outside current view" }),
  ]);
});

test("a lost response never replays a committed add or transfers a PBI from an unexpected sprint", async () => {
  const update: TreeSnapshot = {
    ...tree,
    sprints: [
      { id: "third", name: "Hotfix", pbi_ids: ["card"] },
      { id: sprint.id, name: sprint.name, pbi_ids: ["invoice"] },
    ],
  };
  const read = vi
    .fn<() => Promise<TreeSnapshot>>()
    .mockResolvedValueOnce(tree)
    .mockResolvedValue(update);
  const write = vi.fn<(row: Change) => Promise<void>>().mockRejectedValue(new Error("network"));
  let rows = previewChanges(tree, [tree.pbis[1], tree.pbis[0]], sprint);
  const commands = {
    read,
    write,
    visible: () => true,
    report: (next: Change[]) => {
      rows = next;
    },
  };
  await applyChanges(rows, sprint, commands);
  expect(rows.map((row) => row.status)).toEqual(["saved", "skipped"]);
  await applyChanges(rows, sprint, commands);
  expect(write).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledTimes(2);
});

test("closed sprints and ambiguous membership are excluded from the preview", () => {
  const locked: TreeSnapshot = {
    ...tree,
    sprints: [
      { id: "old", name: "Archived", state: "closed", pbi_ids: ["card", "invoice"] },
      { id: "now", name: "Beta", pbi_ids: ["invoice"] },
      { id: sprint.id, name: sprint.name, pbi_ids: [] },
    ],
  };
  expect(previewChanges(locked, tree.pbis, sprint).map((row) => row.message)).toEqual([
    "Current sprint closed",
    "Conflicting sprint memberships",
    "Estimate required",
  ]);
});

test("offline preview stays readable but Apply is unavailable", async () => {
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  try {
    const user = userEvent.setup();
    setup();
    const dialog = await preview(user);
    expect(dialog.getByRole("button", { name: "Apply (2)" })).toBeDisabled();
    expect(dialog.getByText(/Reconnect/)).toBeVisible();
    expect(readTree).not.toHaveBeenCalled();
  } finally {
    online.mockRestore();
  }
});

test("failed refresh stops the batch and retry never includes an unattempted row", async () => {
  const read = vi
    .fn<() => Promise<TreeSnapshot>>()
    .mockResolvedValueOnce(tree)
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue(tree);
  const write = vi.fn<(row: Change) => Promise<void>>().mockRejectedValueOnce(new Error("lost"));
  let rows = previewChanges(tree, tree.pbis.slice(0, 2), sprint);
  const commands = {
    read,
    write,
    visible: () => true,
    report: (next: Change[]) => {
      rows = next;
    },
  };
  await expect(applyChanges(rows, sprint, commands)).rejects.toThrow("offline");
  expect(rows.map((row) => row.status)).toEqual(["failed", "skipped"]);
  await applyChanges(rows, sprint, commands);
  expect(write.mock.calls.map(([row]) => row.item.id)).toEqual(["card", "card"]);
});

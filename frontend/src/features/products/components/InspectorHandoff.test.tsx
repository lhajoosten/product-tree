import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { savedBranches } from "@/api/branch";
import { readExecution, changeExecution } from "@/api/execution";
import { ApiRequestError } from "@/api/failure";
import type { Execution, TreeSnapshot } from "@/api/generated/types.gen";
import { ExecutionActions, ExecutionPanel } from "./ExecutionPanel";
import { readSpecification } from "@/api/specification";
import { useSpecification } from "../hooks/use-specification";
import { InspectorBlockers } from "./InspectorBlockers";

vi.mock("@/api/specification", () => ({ readSpecification: vi.fn<typeof readSpecification>() }));
vi.mock("@/api/execution", () => ({
  readExecution: vi.fn<typeof readExecution>(),
  changeExecution: vi.fn<typeof changeExecution>(),
}));
vi.mock("@/api/branch", () => ({ savedBranches: vi.fn<typeof savedBranches>() }));
vi.mock("../hooks/use-tree-write", () => ({ useTreeWrite: () => ({ mutationKey: ["tree"] }) }));
vi.mock("@/features/identity/hooks/use-identity-action", () => ({
  useIdentityAction: () => ({ busy: false, run: (save: () => Promise<void>) => save() }),
}));

const path = { workspace_id: "workspace", product_id: "checkout", pbi_id: "retry" };
const tree: TreeSnapshot = {
  icon: "box",
  background: "mountains",
  epics: [],
  features: [],
  pbis: [],
  releases: [],
  tasks: [
    { id: "callback", name: "Retry callback", pbi_id: "retry" },
    { id: "audit", name: "Audit", pbi_id: "other" },
  ],
};
const work: Execution = {
  version: 4,
  spec_revision: 3,
  parent: { task_id: null, stage: "in_progress", actions: ["submit_non_code"] },
  tasks: [],
  history: [
    {
      version: 4,
      task_id: null,
      action: "request_changes",
      actor_id: "reviewer",
      occurred_at: "2026-03-02T10:00:00Z",
      previous: "in_review",
      result: "in_progress",
      parent_before: "in_review",
      parent_after: "in_progress",
      reason: "Runbook omits duplicate order checks",
      spec_revision: 2,
      policy_revision: 1,
    },
  ],
};
const submitted: Execution = {
  ...work,
  version: 5,
  parent: { task_id: null, stage: "in_review", actions: [] },
  history: [
    ...work.history,
    {
      version: 5,
      task_id: null,
      action: "submit_non_code",
      actor_id: "member",
      occurred_at: "2026-03-03T10:00:00Z",
      previous: "in_progress",
      result: "in_review",
      parent_before: "in_progress",
      parent_after: "in_review",
      reason: "Runbook v3 covers duplicate orders",
      spec_revision: 3,
      policy_revision: null,
    },
  ],
};
const action = "Submit non-code evidence";
const confirm = "Confirm · " + action;

function panel({ editable = true, revision = 3, refreshing = false, accountId = "member" } = {}) {
  const reload = vi.fn<() => void>();
  const client = new QueryClient();
  const view = (saved: number, pending: boolean) => (
    <QueryClientProvider client={client}>
      <ExecutionActions
        accountId={accountId}
        path={path}
        tree={tree}
        compact={{ editable, revision: saved, refreshing: pending, reload }}
      />
    </QueryClientProvider>
  );
  const { rerender } = render(view(revision, refreshing));
  return { reload, update: (saved: number, pending = false) => rerender(view(saved, pending)) };
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(readExecution).mockResolvedValue(work);
  vi.mocked(savedBranches).mockResolvedValue([{ ref: "fix/retry", verified_head: "a".repeat(40) }]);
});
afterEach(() => vi.restoreAllMocks());

test("reports only unresolved blockers belonging to this PBI", () => {
  const entry = {
    id: "open",
    task_id: "callback",
    actor_id: "author",
    text: "Need retry fixture",
    created_at: "2026-03-02T10:00:00Z",
    resolved_at: null,
    resolved_by: null,
    resolution: null,
  };
  render(
    <InspectorBlockers
      pbiId="retry"
      tree={{
        ...tree,
        blockers: [
          entry,
          { ...entry, id: "closed", text: "Old failure", resolved_at: entry.created_at },
          { ...entry, id: "other", task_id: "audit", text: "Different PBI" },
        ],
      }}
    />,
  );
  expect(screen.getByRole("listitem")).toHaveTextContent("Retry callback");
  expect(screen.getByRole("listitem")).toHaveTextContent("Need retry fixture");
});

test("shows revision-bound feedback and saved branch snapshots without claiming verification", async () => {
  const user = userEvent.setup();
  panel();
  expect(await screen.findByText(/agent claim, verification results/)).toBeVisible();
  await user.click(screen.getByText("Execution 4 · History (1)"));
  expect(screen.getByText("Changes requested · Revision 2")).toBeVisible();
  const event = within(screen.getByRole("list", { name: "Execution history" })).getByText(
    "Runbook omits duplicate order checks",
  );
  expect(event).toBeVisible();
  expect(event.closest("li")).toHaveTextContent("Revision 2 · Policy 1");
  await user.click(screen.getByText("Branches and pull requests"));
  expect(await screen.findByRole("button", { name: "fix/retry" })).toBeVisible();
  expect(screen.getByLabelText("GitHub pull request URL")).toBeVisible();
});

test("refreshes both revisions before allowing a new decision and blocks offline submissions", async () => {
  const user = userEvent.setup();
  const { reload, update } = panel({ revision: 2 });
  const button = await screen.findByRole("button", { name: action });
  expect(button).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "Refresh work" }));
  expect(reload).toHaveBeenCalledOnce();
  expect(readExecution).toHaveBeenCalledTimes(2);
  update(3, true);
  expect(button).toBeDisabled();
  update(3);
  await waitFor(() => expect(button).toBeEnabled());
  await user.click(button);
  await user.type(
    screen.getByRole("textbox", { name: /Non-code deliverable/ }),
    "Runbook v3 covers duplicate orders",
  );
  const submit = screen.getByRole("button", { name: confirm });
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  fireEvent(window, new Event("offline"));
  expect(submit).toBeDisabled();
  await user.click(submit);
  expect(changeExecution).not.toHaveBeenCalled();
  online.mockReturnValue(true);
  fireEvent(window, new Event("online"));
  await waitFor(() => expect(submit).toBeEnabled());
  vi.mocked(changeExecution).mockResolvedValue(submitted);
  await user.click(submit);
  await waitFor(() =>
    expect(changeExecution).toHaveBeenCalledWith(path, {
      action: "submit_non_code",
      spec_revision: 3,
      version: 4,
      task_id: null,
      reason: "Runbook v3 covers duplicate orders",
    }),
  );
  expect(await screen.findByText("Execution 5 · History (2)")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Confirm implementation" })).toBeNull();
});

test("an authorized reviewer explicitly confirms implementation against the submitted revision", async () => {
  const user = userEvent.setup();
  vi.mocked(readExecution).mockResolvedValue({
    ...submitted,
    parent: { ...submitted.parent, actions: ["request_changes", "complete"] },
  });
  vi.mocked(changeExecution).mockResolvedValue({
    ...submitted,
    version: 6,
    parent: { task_id: null, stage: "implemented", actions: [] },
  });
  panel({ accountId: "reviewer" });
  const evidence = await screen.findByText(/Evidence · Runbook v3/);
  expect(evidence).toHaveTextContent("Revision 3");
  await user.click(screen.getByRole("button", { name: "Confirm implementation" }));
  expect(changeExecution).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Confirm · Confirm implementation" }));
  await waitFor(() =>
    expect(changeExecution).toHaveBeenCalledWith(path, {
      action: "complete",
      spec_revision: 3,
      version: 5,
      task_id: null,
      reason: null,
    }),
  );
  expect(await screen.findByText(/Test acceptance still needs verified evidence/)).toBeVisible();
});

test("a viewer can read history without receiving work or repository controls", async () => {
  panel({ editable: false });
  expect(await screen.findByText("Execution 4 · History (1)")).toBeVisible();
  expect(screen.queryByRole("button", { name: action })).toBeNull();
  expect(screen.queryByText("Branches and pull requests")).toBeNull();
  expect(savedBranches).not.toHaveBeenCalled();
});

test("denied execution reads never expose actions or repository links", async () => {
  vi.mocked(readExecution).mockRejectedValue(
    new ApiRequestError(null, new Response(null, { status: 403 })),
  );
  panel();
  expect(await screen.findByText(/don’t have access/)).toBeVisible();
  expect(screen.queryByRole("button")).toBeNull();
  expect(savedBranches).not.toHaveBeenCalled();
});

function DisplayedSpecification() {
  const draft = useSpecification("member", path);
  return <p>Saved revision {draft.data?.revision}</p>;
}

test.each([undefined, "callback"])(
  "full details compare work to the displayed specification without another read (task %s)",
  async (taskId) => {
    const user = userEvent.setup();
    const draft = {
      revision: 2,
      goal: "Prevent duplicates",
      scope: "",
      rules: "",
      examples: "",
      questions: "",
      criteria: [],
      tasks: taskId
        ? [{ id: taskId, name: "Retry callback", change: "", limits: "", criterion_ids: [] }]
        : [],
    };
    vi.mocked(readSpecification)
      .mockResolvedValueOnce(draft)
      .mockResolvedValue({ ...draft, revision: 3 });
    if (taskId)
      vi.mocked(readExecution).mockResolvedValue({
        ...work,
        tasks: [{ ...work.parent, task_id: taskId }],
      });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <DisplayedSpecification />
        <ExecutionPanel
          accountId="member"
          path={path}
          tree={tree}
          taskId={taskId}
          initiallyOpen={!!taskId}
        />
      </QueryClientProvider>,
    );
    await screen.findByText("Saved revision 2");
    if (!taskId) await user.click(screen.getByRole("button", { name: "Actions and history" }));
    const submit = await screen.findByRole("button", { name: action });
    expect(submit).toBeDisabled();
    expect(readSpecification).toHaveBeenCalledOnce();
    await user.click(screen.getByRole("button", { name: "Refresh work" }));
    expect(await screen.findByText("Saved revision 3")).toBeVisible();
    await waitFor(() => expect(submit).toBeEnabled());
    expect(readSpecification).toHaveBeenCalledTimes(2);
    expect(changeExecution).not.toHaveBeenCalled();
  },
);

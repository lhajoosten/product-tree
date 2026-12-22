import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, test, vi } from "vitest";
import * as api from "@/api/pr-intent";
import type {
  BranchView,
  IntentRequest,
  IntentView,
  OperationView,
} from "@/api/generated/types.gen";
import { PullRequestIntent } from "./PullRequestIntent";

vi.mock("@/api/pr-intent", () => ({
  createIntent: vi.fn<typeof api.createIntent>(),
  intentStatus: vi.fn<typeof api.intentStatus>(),
  preflightIntent: vi.fn<typeof api.preflightIntent>(),
  cancelIntent: vi.fn<typeof api.cancelIntent>(),
  confirmIntent: vi.fn<typeof api.confirmIntent>(),
  reconcileIntent: vi.fn<typeof api.reconcileIntent>(),
}));

const path = { workspace_id: "workspace", product_id: "product", pbi_id: "pbi" };
const work = {
  pbi_id: "pbi",
  pbi_name: "Checkout",
  task_id: null,
  task_name: null,
  verified_head: "a".repeat(40),
};
const branch: BranchView = {
  repository_id: 31,
  owner: "acme",
  repository: "widget",
  ref: "feature/pay",
  current_head: "a".repeat(40),
  work: [work],
};
function saved(body: IntentRequest): IntentView {
  return {
    ...body,
    task_id: body.task_id ?? null,
    account_id: "account",
    product_id: "product",
    pbi_id: "pbi",
    connection_revision: null,
    authorization_revision: null,
    state: "pending",
  };
}
function operation(
  id: string,
  state: OperationView["state"],
  number: number | null = null,
): OperationView {
  return { intent_id: id, state, provider_id: number === null ? null : 900, number };
}

let lastSaved: IntentView;

beforeEach(() => {
  localStorage.clear();
  vi.resetAllMocks();
  vi.mocked(api.createIntent).mockImplementation(async (_path, body) => {
    lastSaved = saved(body);
    return lastSaved;
  });
  vi.mocked(api.intentStatus).mockImplementation(async () => ({
    intent: lastSaved,
    operation: null,
    creation_available: true,
  }));
  vi.mocked(api.preflightIntent).mockImplementation(async (_path, id) => ({
    result: "ready",
    intent: saved({
      id,
      task_id: null,
      repository_id: 31,
      head_ref: "feature/pay",
      head_sha: "a".repeat(40),
      base_ref: "main",
      title: "Checkout",
      body: "Details",
      kind: "implements",
      authorize: true,
    }),
  }));
});

async function prepare() {
  const user = userEvent.setup();
  render(<PullRequestIntent accountId="account" path={path} branch={branch} work={work} />);
  await user.type(await screen.findByLabelText("Target base branch"), "main");
  await user.type(screen.getByLabelText("Pull request title"), "Checkout");
  await user.type(screen.getByLabelText("Pull request body"), "Details");
  await user.click(screen.getByRole("button", { name: "Save proposal and preview" }));
  await screen.findByText(/Preflight ready/);
  return user;
}

test("shows the exact preview and confirms once", async () => {
  vi.mocked(api.confirmIntent).mockImplementation(async (_path, id) =>
    operation(id, "created", 42),
  );
  const user = await prepare();

  expect(screen.getByText(/Repository ID · 31/)).toHaveTextContent("acme/widget");
  expect(screen.getByText(/Target · main/)).toBeVisible();
  expect(screen.getByText(/Work · pbi/)).toHaveTextContent("Implements");
  await user.click(screen.getByRole("button", { name: "Confirm create pull request" }));

  expect(await screen.findByText(/Operation · created · pull request #42/)).toBeVisible();
  expect(api.confirmIntent).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("button", { name: "Confirm create pull request" })).toBeNull();
});

test("does not confirm when the head is stale at the second preflight", async () => {
  const user = await prepare();
  vi.mocked(api.preflightIntent).mockImplementationOnce(async (_path, id) => ({
    result: "stale",
    intent: {
      ...saved({
        id,
        repository_id: 31,
        head_ref: "feature/pay",
        head_sha: "a".repeat(40),
        base_ref: "main",
        title: "Checkout",
        body: "Details",
        kind: "implements",
        authorize: true,
      }),
      state: "stale",
    },
  }));

  await user.click(screen.getByRole("button", { name: "Confirm create pull request" }));

  expect(await screen.findByRole("alert")).toHaveTextContent("stale");
  expect(api.confirmIntent).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: "Confirm create pull request" })).toBeNull();
});

test("lost response never resends and requires an explicit matching selection", async () => {
  vi.mocked(api.confirmIntent).mockRejectedValue(new Error("network"));
  vi.mocked(api.reconcileIntent)
    .mockRejectedValueOnce(new Error("wrong base"))
    .mockImplementationOnce(async (_path, id) => operation(id, "reconciled", 42));
  const user = await prepare();
  vi.mocked(api.intentStatus)
    .mockImplementationOnce(async () => ({
      intent: lastSaved,
      operation: null,
      creation_available: true,
    }))
    .mockImplementation(async (_path, id) => ({
      intent: lastSaved,
      operation: operation(id, "unknown"),
      creation_available: true,
    }));

  await user.click(screen.getByRole("button", { name: "Confirm create pull request" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("unknown");
  await user.click(screen.getByRole("button", { name: "Refresh proposal status" }));
  expect(await screen.findByText(/Operation · unknown/)).toBeVisible();
  await user.type(screen.getByLabelText("Pull request number"), "42");
  await user.click(screen.getByRole("button", { name: "Reconcile selected pull request" }));
  expect(await screen.findByRole("alert")).toBeVisible();
  expect(screen.getByText(/Operation · unknown/)).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Reconcile selected pull request" }));

  expect(await screen.findByText(/Operation · reconciled/)).toBeVisible();
  expect(screen.getByText(/does not establish who created it/)).toBeVisible();
  expect(api.confirmIntent).toHaveBeenCalledTimes(1);
});

test("does not offer creation without a freshly verified link", async () => {
  render(
    <PullRequestIntent
      accountId="account"
      path={path}
      branch={{ ...branch, current_head: "b".repeat(40) }}
      work={work}
    />,
  );

  expect(await screen.findByText(/Review a linked branch/)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Save proposal and preview" })).toBeNull();
});

test("fails closed when a saved recovery reference is malformed", async () => {
  localStorage.setItem("pr-intent:account:workspace:product:pbi:pbi", "not-json");

  render(<PullRequestIntent accountId="account" path={path} branch={branch} work={work} />);

  expect(await screen.findByRole("alert")).toHaveTextContent("recovery reference");
  expect(screen.queryByRole("button", { name: "Save proposal and preview" })).toBeNull();
});

test("restores an uncertain operation without submitting again", async () => {
  const id = "01912345-1234-7123-8123-123456789abc";
  localStorage.setItem(
    "pr-intent:account:workspace:product:pbi:pbi",
    JSON.stringify({ id, sent: true }),
  );
  vi.mocked(api.intentStatus).mockResolvedValue({
    intent: saved({
      id,
      repository_id: 31,
      head_ref: "feature/pay",
      head_sha: "a".repeat(40),
      base_ref: "main",
      title: "Checkout",
      body: "Details",
      kind: "implements",
      authorize: true,
    }),
    operation: operation(id, "unknown"),
    creation_available: true,
  });

  render(<PullRequestIntent accountId="account" path={path} />);

  expect(await screen.findByText(/Operation · unknown/)).toBeVisible();
  expect(screen.getByLabelText("Pull request number")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Confirm create pull request" })).toBeNull();
  expect(api.confirmIntent).not.toHaveBeenCalled();
});

test("retries an unconfirmed proposal with the same ID without creating a PR", async () => {
  vi.mocked(api.createIntent).mockRejectedValueOnce(new Error("network"));
  const user = userEvent.setup();
  render(<PullRequestIntent accountId="account" path={path} branch={branch} work={work} />);
  await user.type(await screen.findByLabelText("Target base branch"), "main");
  await user.type(screen.getByLabelText("Pull request title"), "Checkout");
  await user.type(screen.getByLabelText("Pull request body"), "Details");
  await user.click(screen.getByRole("button", { name: "Save proposal and preview" }));
  expect(await screen.findByRole("alert")).toBeVisible();

  await user.click(screen.getByRole("button", { name: "Retry saving the same proposal" }));

  expect(await screen.findByText(/Preflight ready/)).toBeVisible();
  expect(vi.mocked(api.createIntent).mock.calls[0][1].id).toBe(
    vi.mocked(api.createIntent).mock.calls[1][1].id,
  );
  expect(api.confirmIntent).not.toHaveBeenCalled();
});

test("freezes the selected task and relationship in its proposal", async () => {
  const task = { ...work, task_id: "task", task_name: "Validation" };
  const user = userEvent.setup();
  render(
    <PullRequestIntent
      accountId="account"
      path={path}
      taskId="task"
      branch={{ ...branch, work: [task] }}
      work={task}
    />,
  );
  await user.type(await screen.findByLabelText("Target base branch"), "main");
  await user.selectOptions(screen.getByLabelText("Relationship"), "related");
  await user.type(screen.getByLabelText("Pull request title"), "Validate checkout");

  await user.click(screen.getByRole("button", { name: "Save proposal and preview" }));

  expect(api.createIntent).toHaveBeenCalledWith(
    path,
    expect.objectContaining({ task_id: "task", kind: "related", head_ref: "feature/pay" }),
  );
});

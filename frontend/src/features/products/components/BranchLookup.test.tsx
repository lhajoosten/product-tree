import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, test, vi } from "vitest";
import { changeBranch, lookupBranch, savedBranches } from "@/api/branch";
import { BranchLookup } from "./BranchLookup";

vi.mock("@/api/branch", () => ({
  lookupBranch: vi.fn<typeof lookupBranch>(),
  savedBranches: vi.fn<typeof savedBranches>(),
  changeBranch: vi.fn<typeof changeBranch>(),
}));
const path = { workspace_id: "workspace", product_id: "product", pbi_id: "pbi" };
const head = "a".repeat(40);

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(savedBranches).mockResolvedValue([]);
});
function show() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <BranchLookup accountId="account" path={path} taskId="task" />
    </QueryClientProvider>,
  );
}
test("links the reviewed branch head to the selected task", async () => {
  vi.mocked(lookupBranch).mockResolvedValue({
    repository_id: 12,
    owner: "acme",
    repository: "repo",
    ref: "feature/pay",
    current_head: head,
    work: [],
  });
  vi.mocked(changeBranch).mockResolvedValue();
  const user = userEvent.setup();
  show();
  await user.type(screen.getByLabelText("Branch name"), "feature/pay");
  await user.click(screen.getByRole("button", { name: "Look up branch" }));
  expect(await screen.findByText(/Current head/)).toHaveTextContent(head);
  await user.click(screen.getByRole("button", { name: "Link branch" }));
  expect(changeBranch).toHaveBeenCalledWith(
    path,
    { ref: "feature/pay", repository_id: 12, task_id: "task", head, previous_head: undefined },
    false,
  );
});
test("does not offer a link when the current branch cannot be verified", async () => {
  vi.mocked(lookupBranch).mockResolvedValue({
    repository_id: 12,
    owner: "acme",
    repository: "repo",
    ref: "missing",
    current_head: null,
    work: [],
  });
  const user = userEvent.setup();
  show();
  await user.type(screen.getByLabelText("Branch name"), "missing");
  await user.click(screen.getByRole("button", { name: "Look up branch" }));
  expect(await screen.findByText(/Branch unavailable/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Link branch" })).toBeNull();
});

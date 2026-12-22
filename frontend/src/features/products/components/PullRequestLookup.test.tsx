import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, test, vi } from "vitest";
import { ApiRequestError } from "@/api/failure";
import {
  changePullRequestAssociation,
  listPullRequestAssociations,
  lookupPullRequest,
} from "@/api/pull-request";
import { PullRequestLookup } from "./PullRequestLookup";

vi.mock("@/api/pull-request", () => ({
  lookupPullRequest: vi.fn<typeof lookupPullRequest>(),
  listPullRequestAssociations: vi.fn<typeof listPullRequestAssociations>(),
  changePullRequestAssociation: vi.fn<typeof changePullRequestAssociation>(),
}));
const path = { workspace_id: "workspace", product_id: "product", pbi_id: "pbi" };
const url = "https://github.com/acme/widget/pull/42";

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(listPullRequestAssociations).mockResolvedValue({
    head_ref: "feature/checkout",
    work: [],
  });
});

function show() {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <PullRequestLookup accountId="account" path={path} taskId="task" />
    </QueryClientProvider>,
  );
}

test("looks up and displays the provider result for the selected task", async () => {
  vi.mocked(lookupPullRequest).mockResolvedValue({
    provider: "github",
    title: "Fix checkout",
    state: "open",
    head_sha: "a".repeat(40),
    url,
  });
  const user = userEvent.setup();
  show();

  await user.type(screen.getByLabelText("GitHub pull request URL"), url);
  await user.click(screen.getByRole("button", { name: "Look up pull request" }));

  expect(await screen.findByRole("link", { name: "Fix checkout" })).toHaveAttribute("href", url);
  expect(screen.getByText(/open/)).toHaveTextContent("a".repeat(40));
  expect(lookupPullRequest).toHaveBeenCalledWith(path, url, "task");
});

test("explains when the provider is unavailable", async () => {
  vi.mocked(lookupPullRequest).mockRejectedValue(
    new ApiRequestError(
      {
        code: "pull_request_provider_unavailable",
        request_id: "00000000-0000-4000-8000-000000000001",
        detail: "Unavailable",
      },
      new Response(null, { status: 503 }),
    ),
  );
  const user = userEvent.setup();
  show();

  await user.type(screen.getByLabelText("GitHub pull request URL"), url);
  await user.click(screen.getByRole("button", { name: "Look up pull request" }));

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "unavailable until a provider is connected",
  );
  expect(screen.queryByRole("link")).toBeNull();
});

test("saves a typed task link and refreshes linked work", async () => {
  vi.mocked(lookupPullRequest).mockResolvedValue({
    provider: "github",
    title: "Fix",
    state: "open",
    head_sha: "a".repeat(40),
    url,
  });
  vi.mocked(changePullRequestAssociation).mockResolvedValue();
  const user = userEvent.setup();
  show();

  await user.type(screen.getByLabelText("GitHub pull request URL"), url);
  await user.click(screen.getByRole("button", { name: "Look up pull request" }));
  await user.selectOptions(await screen.findByLabelText("Relationship"), "related");
  await user.click(screen.getByRole("button", { name: "Save link" }));

  expect(changePullRequestAssociation).toHaveBeenCalledWith(
    path,
    { url, task_id: "task", kind: "related" },
    false,
  );
  expect(await screen.findByText("Head branch · feature/checkout")).toBeVisible();
});

test("shows the generic message for other lookup failures", async () => {
  vi.mocked(lookupPullRequest).mockRejectedValue(new Error("network failure"));
  const user = userEvent.setup();
  show();

  await user.type(screen.getByLabelText("GitHub pull request URL"), url);
  await user.click(screen.getByRole("button", { name: "Look up pull request" }));

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Could not look up this pull request. Check the URL and your repository access.",
  );
});

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { ApiRequestError } from "@/api/failure";
import { lookupPullRequest } from "@/api/pull-request";
import type { DraftPath } from "@/api/specification";
import { Button } from "@/core/ui/Button";
import { actionButton } from "@/core/ui/controls";
import { productKey } from "@/core/query/query";

export function PullRequestLookup({
  accountId,
  path,
  taskId,
}: {
  accountId: string;
  path: DraftPath;
  taskId?: string;
}) {
  const [url, setUrl] = useState("");
  const lookup = useMutation({
    mutationKey: [
      ...productKey(accountId, path.workspace_id, path.product_id),
      "pull-request",
      path.pbi_id,
      taskId,
    ],
    mutationFn: (value: string) => lookupPullRequest(path, value, taskId),
    gcTime: 0,
    retry: false,
  });
  let error = "Could not look up this pull request. Check the URL and your repository access.";
  if (
    lookup.error instanceof ApiRequestError &&
    lookup.error.code === "pull_request_provider_unavailable"
  ) {
    error = "GitHub pull request lookup is unavailable until a provider is connected.";
  }
  return (
    <section className="mt-3 grid gap-2" aria-label="Pull request lookup">
      <h4 className="font-semibold">Find a GitHub pull request</h4>
      <p className="text-sm text-muted">
        Look up an existing pull request. This does not link it to work.
      </p>
      <form
        className="grid gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          lookup.mutate(url.trim());
        }}
      >
        <label className="grid gap-1">
          GitHub pull request URL
          <input
            className="rounded border p-2"
            type="url"
            required
            value={url}
            onChange={(event) => {
              setUrl(event.target.value);
              lookup.reset();
            }}
          />
        </label>
        <Button className={actionButton({ tone: "secondary" })} loading={lookup.isPending}>
          Look up pull request
        </Button>
      </form>
      {lookup.isError && <p role="alert">{error}</p>}
      {lookup.data && (
        <div className="text-sm wrap-anywhere">
          <p>
            GitHub · {lookup.data.state} · {lookup.data.head_sha}
          </p>
          <a
            className="font-semibold text-link hover:underline"
            href={lookup.data.url}
            target="_blank"
            rel="noreferrer"
          >
            {lookup.data.title}
          </a>
        </div>
      )}
    </section>
  );
}

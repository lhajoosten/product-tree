import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ApiRequestError } from "@/api/failure";
import {
  changePullRequestAssociation,
  listPullRequestAssociations,
  lookupPullRequest,
} from "@/api/pull-request";
import type { AssociationChange } from "@/api/generated/types.gen";
import type { DraftPath } from "@/api/specification";
import { Button } from "@/core/ui/Button";
import { actionButton } from "@/core/ui/controls";
import { productKey } from "@/core/query/query";

function lookupErrorMessage(error: unknown): string {
  if (error instanceof ApiRequestError && error.code === "pull_request_provider_unavailable") {
    return "GitHub pull request lookup is unavailable until a provider is connected.";
  }
  return "Could not look up this pull request. Check the URL and your repository access.";
}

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
  const [branch, setBranch] = useState("");
  const [kind, setKind] = useState<AssociationChange["kind"]>("implements");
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
  const associations = useQuery({
    queryKey: [
      ...productKey(accountId, path.workspace_id, path.product_id),
      "pr-associations",
      path.pbi_id,
      taskId,
      lookup.data?.url,
      branch,
    ],
    queryFn: () => {
      if (!lookup.data) throw new Error("Look up a pull request first.");
      return listPullRequestAssociations(path, lookup.data.url, taskId, branch || undefined);
    },
    enabled: !!lookup.data,
    gcTime: 0,
    retry: false,
  });
  const change = useMutation({
    mutationFn: ({
      removeLink,
      selectedKind,
    }: {
      removeLink: boolean;
      selectedKind: AssociationChange["kind"];
    }) => {
      if (!lookup.data) throw new Error("Look up a pull request first.");
      return changePullRequestAssociation(
        path,
        { url: lookup.data.url, task_id: taskId, kind: selectedKind },
        removeLink,
      );
    },
    mutationKey: [
      ...productKey(accountId, path.workspace_id, path.product_id),
      "pr-association-change",
      path.pbi_id,
      taskId,
    ],
    onSuccess: () => associations.refetch(),
    gcTime: 0,
    retry: false,
  });
  const current = associations.data?.work.find(
    (work) => work.pbi_id === path.pbi_id && work.task_id === (taskId ?? null),
  );
  const error = lookupErrorMessage(lookup.error);
  return (
    <section className="mt-3 grid gap-2" aria-label="Pull request lookup">
      <h4 className="font-semibold">Find a GitHub pull request</h4>
      <p className="text-sm text-muted">
        Look up an existing pull request and manage its work links.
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
      {lookup.data && (
        <div className="grid gap-2 text-sm">
          <label className="grid gap-1">
            Filter by head branch
            <input
              className="rounded border p-2"
              value={branch}
              onChange={(event) => setBranch(event.target.value)}
            />
          </label>
          {associations.isPending && <p>Loading linked work…</p>}
          {associations.isError && (
            <p role="alert">Could not load linked work. Check repository access.</p>
          )}
          {associations.data && (
            <>
              <p>Head branch · {associations.data.head_ref}</p>
              <ul>
                {associations.data.work.map((work) => (
                  <li key={work.pbi_id + "/" + (work.task_id ?? "")}>
                    <Link
                      from="/workspaces/$workspaceId/products/$productId"
                      hash={
                        work.task_id ? "product/task/" + work.task_id : "product/pbi/" + work.pbi_id
                      }
                      search={({ sprint, planning, board }) => ({ sprint, planning, board })}
                      className="font-semibold text-link hover:underline"
                    >
                      {work.pbi_name}
                      {work.task_name && " / " + work.task_name}
                    </Link>{" "}
                    · {work.kind === "implements" ? "Implements" : "Related"}
                  </li>
                ))}
              </ul>
              {!associations.data.work.length && <p>No linked work in this branch.</p>}
              <label className="grid gap-1">
                Relationship
                <select
                  className="rounded border p-2"
                  value={kind}
                  onChange={(event) => {
                    if (event.target.value === "implements" || event.target.value === "related")
                      setKind(event.target.value);
                  }}
                >
                  <option value="implements">Implements</option>
                  <option value="related">Related</option>
                </select>
              </label>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  className={actionButton({ tone: "secondary" })}
                  loading={change.isPending}
                  onClick={() => change.mutate({ removeLink: false, selectedKind: kind })}
                >
                  Save link
                </Button>
                {current && (
                  <Button
                    type="button"
                    className={actionButton({ tone: "secondary" })}
                    disabled={change.isPending}
                    onClick={() => change.mutate({ removeLink: true, selectedKind: current.kind })}
                  >
                    Remove link
                  </Button>
                )}
              </div>
              {change.isError && (
                <p role="alert">
                  Could not change this link. Check your role and repository access.
                </p>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}

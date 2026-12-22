import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useMutation, useQuery } from "@tanstack/react-query";
import { changeBranch, lookupBranch, savedBranches } from "@/api/branch";
import type { DraftPath } from "@/api/specification";
import { Button } from "@/core/ui/Button";
import { actionButton } from "@/core/ui/controls";
import { productKey } from "@/core/query/query";
import { PullRequestIntent } from "./PullRequestIntent";

function SavedBranches({
  items,
  onSelect,
}: {
  items: Awaited<ReturnType<typeof savedBranches>>;
  onSelect: (name: string) => void;
}) {
  if (items.length === 0) return null;
  return (
    <div>
      <p>Saved branch links (last verified heads):</p>
      <ul>
        {items.map((item) => (
          <li key={item.ref}>
            <button
              type="button"
              className="font-semibold text-link hover:underline"
              onClick={() => onSelect(item.ref)}
            >
              {item.ref}
            </button>{" "}
            · {item.verified_head}
          </li>
        ))}
      </ul>
    </div>
  );
}

function LinkedWork({ result }: { result: Awaited<ReturnType<typeof lookupBranch>> }) {
  return (
    <>
      <p>Linked work:</p>
      <ul>
        {result.work.map((work) => (
          <li key={work.pbi_id + "/" + (work.task_id ?? "")}>
            <Link
              from="/workspaces/$workspaceId/products/$productId"
              hash={work.task_id ? "product/task/" + work.task_id : "product/pbi/" + work.pbi_id}
              search={({ sprint, planning, board }) => ({ sprint, planning, board })}
              className="font-semibold text-link hover:underline"
            >
              {work.pbi_name}
              {work.task_name && " / " + work.task_name}
            </Link>{" "}
            · last verified {work.verified_head}
            {result.current_head &&
              work.verified_head !== result.current_head &&
              " · head changed; review this link"}
          </li>
        ))}
      </ul>
      {!result.work.length && <p>No linked work for this branch.</p>}
    </>
  );
}

function HeadChangeNotice({
  current,
  head,
}: {
  current: Awaited<ReturnType<typeof lookupBranch>>["work"][number] | undefined;
  head: string | null;
}) {
  if (!current || !head || current.verified_head === head) return null;
  return (
    <output>
      The head has changed since this link was verified. Review both heads before updating the link.
    </output>
  );
}

export function BranchLookup({
  accountId,
  path,
  taskId,
}: {
  accountId: string;
  path: DraftPath;
  taskId?: string;
}) {
  const [ref, setRef] = useState("");
  const key = [
    ...productKey(accountId, path.workspace_id, path.product_id),
    "branch",
    path.pbi_id,
    taskId,
  ];
  const saved = useQuery({
    queryKey: [...key, "saved"],
    queryFn: () => savedBranches(path, taskId),
    retry: false,
    gcTime: 0,
  });
  const lookup = useMutation({
    mutationKey: [...key, "lookup"],
    mutationFn: (name: string) => lookupBranch(path, name, taskId),
    retry: false,
    gcTime: 0,
  });
  const current = lookup.data?.work.find(
    (item) => item.pbi_id === path.pbi_id && item.task_id === (taskId ?? null),
  );
  const change = useMutation({
    mutationFn: (remove: boolean) => {
      if (!lookup.data) throw new Error("Look up a branch first.");
      const head = remove ? current?.verified_head : lookup.data.current_head;
      if (!head) throw new Error("Review a branch head first.");
      return changeBranch(
        path,
        {
          ref: lookup.data.ref,
          repository_id: lookup.data.repository_id,
          task_id: taskId,
          head,
          previous_head: remove ? undefined : current?.verified_head,
        },
        remove,
      );
    },
    onSuccess: async () => {
      await saved.refetch();
      if (lookup.data) lookup.mutate(lookup.data.ref);
    },
    retry: false,
    gcTime: 0,
  });
  return (
    <section className="mt-3 grid gap-2" aria-label="GitHub branch links">
      <h4 className="font-semibold">Link a GitHub branch</h4>
      <p className="text-sm text-muted">
        Find an existing branch in the selected repository and link it to this work.
      </p>
      {saved.isError && (
        <output>GitHub branch links are unavailable until repository access is connected.</output>
      )}
      {saved.data && (
        <SavedBranches
          items={saved.data}
          onSelect={(name) => {
            setRef(name);
            lookup.mutate(name);
          }}
        />
      )}
      <form
        className="grid gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          lookup.mutate(ref);
        }}
      >
        <label className="grid gap-1">
          Branch name
          <input
            className="rounded border p-2"
            required
            value={ref}
            onChange={(event) => {
              setRef(event.target.value);
              lookup.reset();
            }}
          />
        </label>
        <Button className={actionButton({ tone: "secondary" })} loading={lookup.isPending}>
          Look up branch
        </Button>
      </form>
      {lookup.isError && (
        <p role="alert">
          Could not verify this branch. Check the selected repository and your access.
        </p>
      )}
      {lookup.data && (
        <div className="grid gap-2 text-sm wrap-anywhere">
          <p>
            GitHub · {lookup.data.owner}/{lookup.data.repository} · {lookup.data.ref}
          </p>
          {lookup.data.current_head ? (
            <p>Current head · {lookup.data.current_head}</p>
          ) : (
            <p>
              Branch unavailable: it may have been removed or renamed, or access may have changed.
            </p>
          )}
          <LinkedWork result={lookup.data} />
          <HeadChangeNotice current={current} head={lookup.data.current_head} />
          <div className="flex flex-wrap gap-2">
            {lookup.data.current_head && (
              <Button
                type="button"
                className={actionButton({ tone: "secondary" })}
                loading={change.isPending}
                onClick={() => change.mutate(false)}
              >
                {current ? "Update link to current head" : "Link branch"}
              </Button>
            )}
            {current && (
              <Button
                type="button"
                className={actionButton({ tone: "secondary" })}
                disabled={change.isPending}
                onClick={() => change.mutate(true)}
              >
                Remove link
              </Button>
            )}
          </div>
          {change.isError && (
            <p role="alert">
              Could not change this link. Refresh the branch and check your role and access.
            </p>
          )}
        </div>
      )}
      <PullRequestIntent
        key={[accountId, path.workspace_id, path.product_id, path.pbi_id, taskId].join("/")}
        accountId={accountId}
        path={path}
        taskId={taskId}
        branch={lookup.data}
        work={current}
      />
    </section>
  );
}

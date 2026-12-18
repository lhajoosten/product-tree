import { Acceptance } from "./ReleaseAcceptance";
import type { Draft, TreeSnapshot, WorkspaceSummary } from "@/api/generated/types.gen";
import type { Branch } from "../lib/hierarchy";

function approved(item: Draft) {
  return item.stage === "approved_for_release" || item.stage === "done";
}
function pending(item: Draft) {
  return !approved(item) && item.stage !== "cancelled";
}
export function groupsFor(items: Draft[]) {
  return [
    { heading: "Awaiting approval", items: items.filter(pending) },
    { heading: "Approved or done", items: items.filter(approved) },
    { heading: "Cancelled", items: items.filter((i) => i.stage === "cancelled") },
  ].filter((group) => group.items.length > 0);
}

export function Readiness({
  tree,
  current,
  select,
  accountId,
  workspace,
  productId,
}: {
  accountId: string;
  workspace: WorkspaceSummary;
  productId: string;
  tree: TreeSnapshot;
  current: Branch;
  select: (key: string) => void;
}) {
  const all = tree.pbis.filter((i) => i.release_id === current.release);
  const outstanding = all.filter(pending);
  const finished = all.filter(approved);
  const planned = new Set(tree.sprints?.flatMap((s) => s.pbi_ids));
  const outside = outstanding.filter((i) => !planned.has(i.id)).length;
  const release = current.release;
  const plan = tree.releases.find((r) => r.id === release);
  return (
    <section aria-label="Whole release" className="rounded-xl bg-inset p-4 text-sm">
      <h2 className="font-semibold">Whole release</h2>
      <p className="mt-2 text-muted">
        {outstanding.length} awaiting approval · {finished.length} approved or done
      </p>
      {outstanding.length + finished.length === 0 ? (
        <p className="mt-3">No active scope to accept.</p>
      ) : (
        release && (
          <Acceptance
            id={release}
            accountId={accountId}
            workspace={workspace}
            productId={productId}
            accepted={plan?.accepted}
            publication={plan?.publication}
          />
        )
      )}
      {outside > 0 && (
        <p className="mt-3 border-t border-divider pt-3 text-muted">
          Planning only · {outside} outside a sprint
        </p>
      )}
      {release && current.key !== release && (
        <button className="mt-3 min-h-9 text-link hover:underline" onClick={() => select(release)}>
          Review full scope
        </button>
      )}
    </section>
  );
}

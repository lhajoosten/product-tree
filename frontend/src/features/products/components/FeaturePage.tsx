import { BranchActivity } from "./Activity";
import { ScopeLink, type BranchProps } from "./BranchScope";
import { useBranchShortcut } from "../hooks/use-branch-shortcut";
import { useRestoreRow } from "../hooks/use-restore-row";
import { usePbiInspection } from "../hooks/use-pbi-inspection";
import { useListOrigin } from "../hooks/use-list-origin";
import { workReferences } from "../lib/work-reference";
import { backlogItems } from "../lib/hierarchy";
import { PbiInspector } from "./PbiInspector";
import { ItemActions } from "./ItemActions";
import { WorkStatus } from "./WorkStatus";
import { Descriptions } from "./Descriptions";

export function FeaturePage(props: BranchProps) {
  const { tree, current, workspace, accountId, product } = props;
  const editable = workspace.role !== "viewer";
  useBranchShortcut("pbi", current.key, editable);
  const items = backlogItems(tree, current);
  const reference = workReferences(tree.pbis, "P");
  const { select, inspection } = usePbiInspection(items, tree.pbis);
  const list = useRestoreRow();
  const { remember } = useListOrigin();
  return (
    <div className="@container">
      <div className="grid gap-6 @min-[46rem]:grid-cols-[minmax(0,2fr)_minmax(17rem,1fr)]">
        <div className="min-w-0">
          <Descriptions {...props} />
          <section aria-label="Delivery work" className="mt-7">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-semibold">
                Delivery work{" "}
                <span className="metadata">
                  {items.length} {items.length === 1 ? "PBI" : "PBIs"}
                </span>
              </h2>
              <ScopeLink {...props} />
            </div>
            <div ref={list} className="divide-y divide-divider">
              {items.map((item) => (
                <div key={item.id} className="flex items-center gap-2 py-1">
                  <button
                    className="flex min-w-0 flex-1 items-center gap-3 rounded-md py-2 text-left text-sm hover:bg-hover"
                    data-row-id={item.id}
                    aria-label={item.name}
                    aria-haspopup="dialog"
                    aria-expanded={inspection?.item.id === item.id}
                    onClick={(event) => select({ id: item.id, opener: event.currentTarget })}
                  >
                    <span className="min-w-0 flex-1 wrap-anywhere">
                      <strong>{item.name}</strong>
                      <span className="block font-mono text-xs text-muted">
                        {reference(item.id)}
                      </span>
                    </span>
                    <WorkStatus stage={item.stage ?? "draft"} />
                  </button>
                  <ItemActions
                    kind="pbi"
                    id={item.id}
                    name={item.name}
                    itemKey={current.key.split("/")[0] + "/pbi/" + item.id}
                    rememberRow={() => {
                      remember(
                        item.id,
                        list.current?.closest("[data-product-content]")?.scrollTop ?? 0,
                      );
                    }}
                  />
                </div>
              ))}
              {!items.length && (
                <p className="py-3 text-sm text-muted">
                  {current.release ? "No delivery work in this release." : "No delivery work yet."}
                </p>
              )}
            </div>
            {inspection && (
              <PbiInspector
                key={inspection.item.id}
                {...inspection}
                visibleIds={items.map((item) => item.id)}
                editable={editable}
                reference={reference(inspection.item.id)}
                planning={workspace}
                accountId={accountId}
                workspaceId={workspace.id}
                productId={product.id}
                tree={tree}
                byProduct={current.key.startsWith("product/")}
                count={items.length}
              />
            )}
          </section>
        </div>
        <BranchActivity {...props} kind="feature" />
      </div>
    </div>
  );
}

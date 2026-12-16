import { productBody } from "@/core/ui/product-layout";
import { actionButton, controlInput } from "@/core/ui/controls";
import { useAppForm, useStore } from "@/core/form/use-app-form";
import type { Measure } from "@/features/products/lib/progress";
import { ExecutionPanel } from "./ExecutionPanel";
import { stages } from "@/features/products/lib/execution";
import { productQuery } from "@/features/products/lib/product-query";
import { Button } from "@/core/ui/Button";
import { useProductSnapshot } from "@/features/products/hooks/use-product-snapshot";
import { skipped, useRouteQuery } from "@/core/query/query";
import { useTreeChange } from "@/features/products/hooks/use-tree-change";
import { treeQuery } from "@/features/products/lib/tree-query";
import { BackgroundPicker } from "./CardBackground";
import { Estimate } from "./Estimate";
import { PolicyPanel } from "./PolicyPanel";
import { Link, useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { useState } from "react";
import { Select } from "@/core/ui/Select";
import { PageHeading } from "@/core/components/PageHeading";
import type { TreeChange } from "@/api/tree";
import type { Item, ProductIcon, TreeSnapshot, WorkspaceSummary } from "@/api/generated/types.gen";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";
import { AccessFeedback, ActionFeedback } from "@/features/identity/components/controls";
import { Explorer, SplitPane } from "./Explorer";
import { Glyph } from "@/core/icons";
import { DraftPanel } from "./DraftPanel";
import { Sprint } from "./Sprint";
import { Backlog } from "./Backlog";
import { ReleasePlanner } from "./ReleasePlanner";
import { type Branch } from "@/features/products/lib/hierarchy";
import { useTreeSelection } from "@/features/products/hooks/use-tree-selection";

const icons: ProductIcon[] = ["box", "chef", "book", "leaf", "code", "star"];

type Save = (change: TreeChange) => Promise<void>;
type Props = { workspace: WorkspaceSummary; product: Item; tree: TreeSnapshot };

function child(parent: Branch, name: string): TreeChange {
  const release_id = parent.release;
  switch (parent.kind) {
    case "product":
      return { kind: "release", name };
    case "release":
    case "unscheduled":
      return { kind: "epic", release_id, name };
    case "epic":
      return { kind: "feature", epic_id: parent.id, release_id, name };
    case "feature":
      return { kind: "pbi", feature_id: parent.id, release_id, name };
    default:
      throw new Error("A draft has no editable children");
  }
}

function options(parent: Branch, tree: TreeSnapshot) {
  const release = parent.release;
  if (!release) return [];
  if (parent.kind === "release") return tree.epics.filter((e) => !e.release_ids.includes(release));
  if (parent.kind === "epic")
    return tree.features.filter((f) => f.epic_id === parent.id && !f.release_ids.includes(release));
  return [];
}

function AddItem({
  pending,
  parent,
  save,
  tree,
}: {
  pending?: string;
  parent: Branch;
  save: Save;
  tree: TreeSnapshot;
}) {
  const create = useAppForm({
    defaultValues: { name: "" },
    onSubmit: async ({ value: { name } }) => {
      if (name.trim()) await save(child(parent, name.trim()));
    },
  });
  const name = useStore(create.store, (state) => state.values.name);
  const plan = useAppForm({
    defaultValues: { existing: "" },
    onSubmit: async ({ value: { existing } }) => {
      if (!parent.release || !existing) return;
      await save(
        parent.kind === "release"
          ? { kind: "plan_epic", epic_id: existing, release_id: parent.release }
          : { kind: "plan_feature", feature_id: existing, release_id: parent.release },
      );
    },
  });
  const existing = useStore(plan.store, (state) => state.values.existing);
  if (parent.kind === "pbi") return null;
  const choices = options(parent, tree);
  const kind = child(parent, "").kind;
  const label = kind === "pbi" ? "draft PBI" : kind;
  return (
    <div className="space-y-5">
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void create.handleSubmit();
        }}
      >
        <label className="min-w-0 flex-auto text-sm font-medium">
          <span className="mb-2 block">
            {kind === "pbi" ? "PBI title" : "New " + kind + " name"}
          </span>
          <input
            className={controlInput()}
            required
            maxLength={120}
            value={name}
            onChange={(event) => create.setFieldValue("name", event.target.value)}
          />
        </label>
        <Button loading={pending === kind} disabled={!name.trim()} className={actionButton()}>
          Create {label}
        </Button>
      </form>
      {choices.length > 0 && (
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void plan.handleSubmit();
          }}
        >
          <Select
            label={`Existing ${kind}`}
            required
            value={existing}
            onValueChange={(value) => plan.setFieldValue("existing", value)}
            options={[
              { value: "", label: kind === "epic" ? "Choose an epic" : "Choose a feature" },
              ...choices.map((item) => ({ value: item.id, label: item.name })),
            ]}
          />
          <Button
            loading={pending === "plan_" + kind}
            className={actionButton()}
            disabled={!existing}
          >
            Include {kind}
          </Button>
        </form>
      )}
    </div>
  );
}

type DetailProps = { accountId: string; current: Branch; select: (key: string) => void } & Props;

function BranchEditor({ accountId, workspace, product, tree, current, select }: DetailProps) {
  const router = useRouter();
  const mutation = useTreeChange(accountId, workspace.id, product.id);
  const action = useIdentityAction();
  function save(change: TreeChange) {
    return action.run(
      async () => {
        const location = router.state.location.href;
        const item = await mutation.run(change);
        if (
          item === skipped ||
          location !== router.state.location.href ||
          router.state.matches.some((match) => match.status === "error")
        )
          return;
        if (change.kind === "icon" || change.kind === "background") return;
        if (change.kind === "release") {
          select(item.id);
          return;
        }
        const scope = current.key.split("/")[0];
        select(scope + "/" + change.kind.replace("plan_", "") + "/" + item.id);
      },
      "Could not save this change. Check the tree before retrying.",
      {
        target:
          change.kind === "icon"
            ? change.icon
            : change.kind === "background"
              ? change.background
              : change.kind,
      },
    );
  }
  return (
    <fieldset disabled={action.busy || mutation.busy} className="mt-7 min-w-0 space-y-5">
      <AddItem pending={action.pending} parent={current} save={save} tree={tree} />
      {current.kind === "product" && (
        <fieldset aria-label="Product icon">
          <p className="mb-2 text-sm font-medium">Product icon</p>
          <div className="flex flex-wrap gap-2">
            {icons.map((icon) => (
              <Button
                loading={action.pending === icon}
                key={icon}
                type="button"
                className="rounded-lg border border-[#d1ded7] p-2.5 hover:bg-emerald-50 aria-pressed:border-teal-700 aria-pressed:bg-[#dcf3e8] aria-pressed:text-teal-900"
                aria-label={icon}
                title={icon}
                aria-pressed={icon === tree.icon}
                onClick={() => void save({ kind: "icon", icon })}
              >
                <Glyph icon={icon} />
              </Button>
            ))}
          </div>
        </fieldset>
      )}
      {current.kind === "product" && (
        <BackgroundPicker
          pending={action.pending}
          value={tree.background}
          choose={(background) => void save({ kind: "background", background })}
        />
      )}
      {action.feedback && <ActionFeedback feedback={action.feedback} />}
    </fieldset>
  );
}

function WorkDetails({ accountId, current, tree, workspace, product }: DetailProps) {
  const editable = workspace.role !== "viewer";
  const pbi =
    current.kind === "pbi" ? current.id : tree.tasks?.find((t) => t.id === current.id)?.pbi_id;
  if (!pbi) return null;
  const item = tree.pbis.find((row) => row.id === pbi);
  return (
    <>
      {current.kind === "pbi" && (
        <ReleasePlanner
          accountId={accountId}
          workspaceId={workspace.id}
          productId={product.id}
          current={current}
          releases={tree.releases}
          editable={editable}
        />
      )}
      {item && current.kind === "pbi" && (
        <Estimate
          accountId={accountId}
          key={item.id + "/" + item.estimate_minutes}
          workspace={workspace}
          productId={product.id}
          item={item}
        />
      )}
      <ExecutionPanel
        key={current.key}
        accountId={accountId}
        path={{ workspace_id: workspace.id, product_id: product.id, pbi_id: pbi }}
        tree={tree}
        taskId={current.kind === "task" ? current.id : undefined}
      />
      <DraftPanel
        accountId={accountId}
        key={pbi}
        path={{ workspace_id: workspace.id, product_id: product.id, pbi_id: pbi }}
        taskId={current.kind === "task" ? current.id : undefined}
        editable={editable}
      />
    </>
  );
}

function childrenLabel(item: Branch) {
  if (item.kind === "task") return "Task";
  if (item.kind === "pbi") return "PBI";
  return item.count + (item.count === 1 ? " PBI" : " PBIs");
}

function workLabel(current: Branch, tree: TreeSnapshot) {
  if (current.kind === "task")
    return stages[tree.tasks?.find((task) => task.id === current.id)?.stage ?? "todo"] + " task";
  if (current.kind === "pbi")
    return stages[tree.pbis.find((p) => p.id === current.id)?.stage ?? "draft"] + " PBI";
  return current.kind;
}

function Details(props: DetailProps) {
  const { workspace, tree, current, select } = props;
  const work = current.kind === "pbi" || current.kind === "task";
  return (
    <div data-product-body className={productBody({ list: false })}>
      <p className="mb-2 text-xs font-semibold tracking-widest text-teal-800 uppercase">
        {workLabel(current, tree)}
      </p>
      <PageHeading focus>{current.name}</PageHeading>
      {!work && (
        <p className="mt-2 text-sm text-slate-600">
          {current.count} {current.count === 1 ? "PBI" : "PBIs"}
        </p>
      )}
      {current.kind === "product" && !tree.releases.length && (
        <p className="mt-5 text-slate-600">This product has no releases yet</p>
      )}
      {current.kind === "unscheduled" && (
        <p className="mt-3 text-sm text-slate-600">
          All epics and features are available here. Only PBIs without a release are shown.
        </p>
      )}
      <AccessFeedback />
      {current.kind === "product" && (
        <PolicyPanel
          accountId={props.accountId}
          key={props.product.id}
          path={{ workspace_id: workspace.id, product_id: props.product.id }}
          owner={workspace.role === "owner"}
          pbis={tree.pbis}
        />
      )}
      {work ? (
        <WorkDetails {...props} />
      ) : (
        workspace.role !== "viewer" && <BranchEditor {...props} />
      )}
      {current.children.length > 0 && (
        <ul className="mt-8 divide-y divide-[#d7e4dc] border-y border-[#d7e4dc]">
          {current.children.map((c) => (
            <li key={c.key}>
              <button
                className="flex w-full items-center justify-between gap-4 py-3 text-left text-sm font-medium hover:text-teal-800"
                onClick={() => select(c.key)}
              >
                <span>{c.name}</span>
                <span className="flex shrink-0 items-center gap-2 text-xs text-slate-600">
                  {childrenLabel(c)} <Glyph icon="right" />
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const productRoute = "/workspaces/$workspaceId_/products/$productId";
function ProductViews() {
  const navigate = useNavigate({ from: "/workspaces/$workspaceId/products/$productId" });
  const { view } = useSearch({ from: productRoute });

  return (
    <nav aria-label="Product views" className="mt-4 flex gap-1">
      {(
        [
          ["Structure", undefined],
          ["Backlog", "backlog"],
          ["Sprint", "sprint"],
        ] as const
      ).map(([name, value]) => (
        <button
          key={name}
          className="px-3 py-2 text-sm font-medium rounded-lg text-slate-600 hover:bg-emerald-50 aria-pressed:bg-[#def1e7] aria-pressed:text-teal-900"
          aria-pressed={view === value}
          onClick={() => {
            if (view === value) return;
            void navigate({
              search: ({ sprint }) => ({ view: value, sprint }),
              hash: true,
              resetScroll: false,
            });
          }}
        >
          {name}
        </button>
      ))}{" "}
    </nav>
  );
}

export function ProductTree({
  accountId,
  workspace,
  productId,
}: Omit<Props, "tree" | "product"> & { accountId: string; productId: string }) {
  const [measure, setMeasure] = useState<Measure>("items");
  const product = useRouteQuery(productQuery(accountId, workspace.id, productId));
  const tree = useProductSnapshot(treeQuery(accountId, workspace.id, product.id));
  const { view } = useSearch({ from: productRoute });
  const { root, path, current, opened, toggle, select, collapse } = useTreeSelection(product, tree);
  const release = tree.releases.find((item) => item.id === current.release);
  // A new content pane starts at the top. Keep the same PBI mounted across release changes.
  const detailKey = current.kind === "pbi" ? current.id : current.key;
  return (
    <SplitPane
      contentKey={view ? view + "/" + current.key : detailKey}
      explorer={
        <Explorer
          root={root}
          nav={{ active: path.at(-1)?.key ?? "unavailable", opened, toggle, select }}
          background={tree.background}
          icon={tree.icon}
          subtitle={release ? "Draft " + release.name : "No releases published"}
          collapse={collapse}
        />
      }
    >
      <div data-product-navigation>
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#d7e4dc] pb-4 text-sm">
          <nav aria-label="Breadcrumb" className="flex min-w-0 flex-wrap items-center gap-1">
            {path.map((item) => (
              <span key={item.key} className="flex min-w-0 items-center gap-1">
                <button
                  className="min-w-0 text-left text-teal-900 hover:underline aria-current:font-semibold"
                  aria-current={item === current || undefined}
                  onClick={() => select(item.key)}
                >
                  {item.name}
                </button>
                {item !== current && <Glyph icon="right" />}
              </span>
            ))}
          </nav>
          <Link
            to="/workspaces/$workspaceId"
            params={{ workspaceId: workspace.id }}
            className="text-teal-900 hover:underline"
          >
            ← All products
          </Link>
        </div>
        <ProductViews />
      </div>
      {!path.length && <output>That path is unavailable. Select an item in the explorer.</output>}
      {view === "sprint" ? (
        <Sprint
          accountId={accountId}
          workspace={workspace}
          productId={product.id}
          tree={tree}
          scope={path.at(-1)}
        />
      ) : view === "backlog" ? (
        <Backlog
          choice={{ measure, setMeasure }}
          accountId={accountId}
          workspace={workspace}
          productId={product.id}
          tree={tree}
          scope={path.at(-1)}
        />
      ) : (
        <Details
          accountId={accountId}
          workspace={workspace}
          product={product}
          tree={tree}
          current={current}
          select={select}
        />
      )}
    </SplitPane>
  );
}

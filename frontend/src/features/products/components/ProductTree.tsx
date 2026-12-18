import { Descriptions } from "./Descriptions";
import { Renaming } from "../lib/renaming";
import { RecoveryButton, RetirementProvider } from "./Retirement";
import { OrderedExplorer } from "./Reorder";
import { RenameProvider, ItemTitle } from "./Rename";
import { tv } from "tailwind-variants";
import { ProductChoices } from "./ProductChoices";
import { Creation } from "../lib/creation";
import { CreationDialog } from "./CreateWork";
import { Releases } from "./Releases";
import { useCreateFocus } from "../hooks/use-create-focus";
import { ProgressBreakdown, type MeasureChoice } from "./ProgressBreakdown";
import { backlogItems, hierarchy } from "../lib/hierarchy";
import { ListContext } from "@/features/products/lib/list-origin";
import { useListNavigation } from "@/features/products/hooks/use-list-navigation";
import { useListOrigin } from "@/features/products/hooks/use-list-origin";
import { useProductEntry } from "@/features/products/hooks/use-product-entry";
import { ProgressSummary } from "./SprintProgress";
import { productBody, productHeading } from "@/core/ui/product-layout";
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
import { Link, useRouter, useSearch } from "@tanstack/react-router";
import { useContext, useState } from "react";
import { Select } from "@/core/ui/Select";
import { PageHeading } from "@/core/components/PageHeading";
import type { TreeChange } from "@/api/tree";
import type { Item, ProductIcon, TreeSnapshot, WorkspaceSummary } from "@/api/generated/types.gen";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";
import { AccessFeedback, ActionFeedback } from "@/features/identity/components/controls";
import { BranchActions } from "./ItemActions";
import { SplitPane } from "./Explorer";
import { NewWorkButton } from "./NewWorkButton";
import { ProductRoles } from "./ProductRoles";
import { Glyph, SlidersHorizontal } from "@/core/icons";
import { canEditGoal } from "./Goal";
import { DraftPanel } from "./DraftPanel";
import { Sprint } from "./Sprint";
import { Backlog, initialFilters } from "./Backlog";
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

  const choices = options(parent, tree);
  const kind = child(parent, "").kind;
  const focus = useCreateFocus<HTMLInputElement>(kind);
  const label = kind === "pbi" ? "draft PBI" : kind;
  return (
    <div className="space-y-5">
      <p className="metadata">
        Under {parent.name}
        {parent.release ? " · In selected release" : kind === "release" ? "" : " · No release"}
      </p>
      <form
        className="flex max-w-2xl flex-wrap items-end gap-3"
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
            ref={focus}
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
          className="flex max-w-2xl flex-wrap items-end gap-3"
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

function BranchEditor({
  accountId,
  workspace,
  product,
  tree,
  current,
  select,
  appearance = false,
}: DetailProps & { appearance?: boolean }) {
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
        const scope = current.key.split("/")[0] || "product";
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
      {!appearance && <AddItem pending={action.pending} parent={current} save={save} tree={tree} />}
      {appearance && (
        <fieldset aria-label="Product icon">
          <p className="mb-2 text-sm font-medium">Product icon</p>
          <div className="flex flex-wrap gap-2">
            {icons.map((icon) => (
              <Button
                loading={action.pending === icon}
                key={icon}
                type="button"
                className="rounded-lg border border-divider p-2.5 hover:bg-hover aria-pressed:border-focus aria-pressed:bg-selection aria-pressed:text-link"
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
      {appearance && (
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

function LinkedTasks({ current, tree, select }: Pick<DetailProps, "current" | "tree" | "select">) {
  if (!current.children.length) return null;
  const status = new Map(tree.tasks?.map((task) => [task.id, task.stage]));
  return (
    <ul aria-label="Linked tasks" className="mt-3 divide-y divide-divider">
      {current.children.map((node) => (
        <li key={node.key} className="flex items-center gap-1">
          <button
            className="flex w-full items-center justify-between gap-3 py-3 text-left text-sm font-medium text-link hover:underline"
            aria-label={node.name}
            onClick={() => select(node.key)}
          >
            {node.name}
            <span className="metadata">{stages[status.get(node.id) ?? "todo"]}</span>
          </button>
          <BranchActions item={node} />
        </li>
      ))}
    </ul>
  );
}

function workTarget(current: Branch, tree: TreeSnapshot) {
  if (current.kind === "pbi") return { pbi: current.id, taskId: undefined };
  const task = tree.tasks?.find((t) => t.id === current.id);
  return { pbi: task?.pbi_id, taskId: task?.id };
}

function WorkDetails({ accountId, current, tree, workspace, product, select }: DetailProps) {
  const editable = workspace.role !== "viewer";
  const canEditTask = useContext(Renaming)(current) !== undefined;
  const { pbi, taskId } = workTarget(current, tree);
  if (!pbi) return null;
  const item = tree.pbis.find((row) => row.id === pbi);

  const plan = tree.sprints?.find((sprint) => sprint.pbi_ids.includes(pbi));
  return (
    <div className="@container">
      <div className="grid items-start gap-6 @min-[54rem]:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0">
          <DraftPanel
            goalEditable={canEditGoal(tree, pbi)}
            accountId={accountId}
            key={pbi}
            path={{ workspace_id: workspace.id, product_id: product.id, pbi_id: pbi }}
            taskId={taskId}
            editable={taskId ? canEditTask : editable}
          />

          <LinkedTasks current={current} tree={tree} select={select} />
        </div>
        <section
          aria-label="Planning and history"
          className="min-w-0 rounded-xl border border-divider bg-raised p-4 text-sm @min-[54rem]:mt-6 [&_form_button]:text-sm [&_form_button]:py-1.5"
        >
          <h2 className="section-title">Planning and history</h2>
          <p className="mt-3 font-semibold">Sprint</p>
          <p className="mt-1 text-muted">{plan?.name ?? "No sprint"}</p>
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
              key={item.id}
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
            taskId={taskId}
          />
        </section>
      </div>
    </div>
  );
}

function ReturnToList() {
  const { origin, back } = useListOrigin();
  if (!origin) return null;
  return (
    <button className="mb-4 text-sm font-medium text-link hover:underline" onClick={back}>
      <span aria-hidden="true">← </span>
      {origin.search.view === "backlog"
        ? "Back to backlog"
        : origin.search.view === "releases"
          ? "Back to releases"
          : "Back to sprint"}
    </button>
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

function ProductSettings(props: DetailProps) {
  const { workspace, tree } = props;
  return (
    <div data-product-body data-product-settings className={productBody({ work: true })}>
      <PageHeading focus>Product settings</PageHeading>
      <p className="mt-1 text-sm text-muted">{props.product.name}</p>
      {workspace.role !== "viewer" && (
        <>
          <section className="mt-6 border-t border-divider pt-5">
            <h2 className="section-title">Appearance</h2>
            <BranchEditor {...props} appearance />
          </section>
          <section className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-divider pt-5">
            <h2 className="section-title">Access</h2>
            <ProductRoles
              settings
              accountId={props.accountId}
              key={workspace.role}
              product={props.product}
              workspace={workspace}
            />
          </section>
        </>
      )}
      <PolicyPanel
        accountId={props.accountId}
        key={props.product.id}
        path={{ workspace_id: workspace.id, product_id: props.product.id }}
        owner={workspace.role === "owner"}
        pbis={tree.pbis}
      />
    </div>
  );
}

function StructureCounts({
  root,
  tree,
  count,
}: {
  root: boolean;
  tree: TreeSnapshot;
  count: number;
}) {
  return (
    <p data-structure-counts className="mt-2 text-sm text-muted">
      {root && (
        <>
          {tree.epics.length} {tree.epics.length === 1 ? "epic" : "epics"} · {tree.features.length}{" "}
          {tree.features.length === 1 ? "feature" : "features"} ·{" "}
        </>
      )}
      {count} {count === 1 ? "PBI" : "PBIs"}
    </p>
  );
}
function ProductMap({ product, tree, workspace, select }: DetailProps) {
  const { open } = useContext(Creation);
  const editable = workspace.role !== "viewer";
  const epics = hierarchy(product, tree, true).children;
  return (
    <section className="mt-6 space-y-4" aria-label="Product map">
      {epics.map((epic) => (
        <section key={epic.id} className="rounded-xl border border-divider px-4 py-2">
          <div className="flex flex-wrap items-center justify-between gap-2 py-2">
            <h2 className="text-lg font-semibold">
              <button
                className="text-left wrap-anywhere hover:text-link"
                onClick={() => select(epic.key)}
              >
                {epic.name} <span className="metadata">· {epic.count}</span>
              </button>
            </h2>
            <BranchActions item={epic} create={editable ? open : undefined} />
          </div>
          {epic.children.map((feature) => (
            <div
              key={feature.id}
              className="flex items-center gap-3 border-t border-divider py-1 text-sm"
            >
              <button
                className="flex flex-1 items-center gap-2 py-2 text-left hover:text-link"
                onClick={() => select(feature.key)}
              >
                <Glyph icon="feature" />
                <span className="flex-1 wrap-anywhere">{feature.name}</span>
                <span className="metadata">{childrenLabel(feature)}</span>
              </button>
              <BranchActions item={feature} create={editable ? open : undefined} />
            </div>
          ))}
        </section>
      ))}
    </section>
  );
}
function BranchCreation(props: DetailProps) {
  const { current, workspace } = props;
  const { create } = useSearch({ from: productRoute });
  if (workspace.role === "viewer") return null;
  const label = current.kind === "feature" ? "New PBI" : "Add to " + current.name;
  return (
    <details key={current.key} open={create ? true : undefined} className="mt-4">
      <summary className="cursor-pointer text-sm font-semibold text-link">{label}</summary>
      <BranchEditor {...props} />
    </details>
  );
}
type OverviewProps = DetailProps & { choice: MeasureChoice };
function BranchProgress({
  items,
  choice,
  root,
}: {
  items: TreeSnapshot["pbis"];
  choice: MeasureChoice;
  root: boolean;
}) {
  if (!items.length) return null;
  if (!root) return <ProgressBreakdown items={items} {...choice} />;
  return (
    <>
      <ProgressSummary planned={items} />
      <details className="mt-3">
        <summary className="cursor-pointer text-sm text-link">Progress details</summary>
        <ProgressBreakdown items={items} {...choice} />
      </details>
    </>
  );
}
function BranchDetails(props: OverviewProps) {
  const { open } = useContext(Creation);
  const { workspace, tree, current, select } = props;
  const items = backlogItems(tree, current);
  const root = current.kind === "product";
  return (
    <>
      <Descriptions key={current.key} {...props} />
      <StructureCounts root={root} tree={tree} count={items.length} />
      <BranchProgress items={items} choice={props.choice} root={root} />
      {current.kind === "unscheduled" && (
        <p className="mt-3 text-sm text-muted">
          All epics and features are available here. Only PBIs without a release are shown.
        </p>
      )}

      {root && <ProductMap {...props} />}
      {!root && current.children.length > 0 && (
        <ul className="mt-8 divide-y divide-divider border-y border-divider">
          {current.children.map((c) => (
            <li key={c.key} className="flex items-center gap-2">
              <button
                className="flex w-full items-center justify-between gap-4 py-3 text-left text-sm font-medium hover:text-action"
                onClick={() => select(c.key)}
              >
                <span>{c.name}</span>
                <span className="flex shrink-0 items-center gap-2 metadata">
                  {childrenLabel(c)} <Glyph icon="right" />
                </span>
              </button>
              <BranchActions item={c} create={workspace.role === "viewer" ? undefined : open} />
            </li>
          ))}
        </ul>
      )}

      {root && !tree.epics.length && workspace.role !== "viewer" && (
        <p className="mt-5 text-muted">Start with an epic. You can plan a release later.</p>
      )}
      {!root && <BranchCreation {...props} />}
      {root && !tree.releases.length && (
        <p className="mt-5 text-sm text-muted">This product has no releases yet</p>
      )}
    </>
  );
}

function StructureOrRelease(props: OverviewProps) {
  const { view } = useSearch({ from: productRoute });
  if (view === "settings") return <ProductSettings {...props} />;
  if (view !== "releases") return <Details {...props} />;
  return (
    <Releases
      {...props}
      editor={props.workspace.role !== "viewer" && <BranchEditor {...props} />}
    />
  );
}

function Details(props: OverviewProps) {
  const { open } = useContext(Creation);
  const { tree, current } = props;
  const work = current.kind === "pbi" || current.kind === "task";
  return (
    <div data-product-body className={productBody({ work })}>
      {work && <ReturnToList />}
      {current.kind !== "product" && (
        <p className="mb-2 text-xs font-semibold tracking-widest text-action uppercase">
          {workLabel(current, tree)}
        </p>
      )}
      <div className={productHeading()}>
        <div className="flex min-w-0 items-center gap-2">
          <PageHeading focus content={<ItemTitle item={current} />}>
            {current.name}
          </PageHeading>
          <BranchActions
            item={current}
            detail
            create={props.workspace.role === "viewer" ? undefined : open}
          />
        </div>
        {current.kind === "product" && props.workspace.role !== "viewer" && (
          <div className="flex max-w-full flex-wrap gap-2">
            <NewWorkButton label="New epic" onClick={() => open("epic")} />
            <NewWorkButton label="New release" onClick={() => open("release")} />
          </div>
        )}
      </div>
      <AccessFeedback />
      {work ? <WorkDetails {...props} /> : <BranchDetails {...props} />}
    </div>
  );
}

function Breadcrumb({ path, select }: { path: Branch[]; select: (key: string) => void }) {
  const current = path.at(-1);
  const { view } = useSearch({ from: productRoute });
  return (
    <nav
      aria-label="Breadcrumb"
      className="flex min-w-0 flex-wrap items-center gap-1 wrap-anywhere"
    >
      {path.length === 1 ? (
        <>
          <span className="text-muted">{path[0].name}</span>
          <Glyph icon="right" />
          <span aria-current="page" className="font-semibold capitalize">
            {view === "sprint" ? "Sprints" : (view ?? "Overview")}
          </span>
        </>
      ) : (
        path.map((item) => (
          <span key={item.key} className="flex min-w-0 items-center gap-1">
            <button
              className="min-w-0 text-left text-link hover:underline aria-current:font-semibold"
              aria-current={item === current || undefined}
              onClick={() => select(item.key)}
            >
              {item.name}
            </button>
            {item !== current && <Glyph icon="right" />}
          </span>
        ))
      )}
    </nav>
  );
}

const scopeStyle = tv({
  base: "flex flex-wrap gap-2",
  variants: {
    inline: { true: "min-w-0 max-w-full [&>button]:min-h-10", false: "mt-3 items-center text-sm" },
  },
});

function Scope({
  path,
  select,
  inline = false,
}: {
  inline?: boolean;
  path: Branch[];
  select: (key: string) => void;
}) {
  if (path.length === 1) return null;
  const release = path.find((item) => item.kind === "release" || item.kind === "unscheduled");
  const branch = path.at(-1);
  const filtered = branch !== release ? branch : undefined;
  const productKey = filtered ? "product/" + filtered.kind + "/" + filtered.id : "product";
  return (
    <fieldset aria-label="Current scope" className={scopeStyle({ inline })}>
      {release && (
        <button
          className="max-w-full truncate rounded-md bg-badge px-3 py-1.5 font-medium text-link hover:bg-hover"
          aria-label={"Clear release " + release.name}
          onClick={() => select(productKey)}
        >
          {!inline && "Release · "}
          {release.name} ×
        </button>
      )}
      {filtered && (
        <button
          className="max-w-full truncate rounded-md bg-badge px-3 py-1.5 font-medium text-link hover:bg-hover"
          aria-label={"Clear branch " + filtered.name}
          onClick={() => select(release?.key ?? "product")}
        >
          {!inline && "Branch · "}
          {filtered.name} ×
        </button>
      )}
      {!inline && (
        <button className="px-1 py-1 text-link hover:underline" onClick={() => select("product")}>
          Show whole product
        </button>
      )}
    </fieldset>
  );
}

function scopeAboveHeading(view: string | undefined, path: Branch[]) {
  return !path.length || view === "sprint" || view === "releases";
}

const productRoute = "/workspaces/$workspaceId_/products/$productId";
function explorerReleases(tree: TreeSnapshot) {
  const counts = new Map<string, number>();
  for (const pbi of tree.pbis)
    if (pbi.release_id) counts.set(pbi.release_id, (counts.get(pbi.release_id) ?? 0) + 1);
  return tree.releases.map(({ id, name }) => ({ id, key: id, name, count: counts.get(id) ?? 0 }));
}

export function ProductTree({
  accountId,
  workspace,
  productId,
}: Omit<Props, "tree" | "product"> & { accountId: string; productId: string }) {
  const listOrigin = useListNavigation();
  const { open } = useContext(Creation);
  const [filters, update] = useState(initialFilters);
  const [measure, setMeasure] = useState<Measure>("items");
  const product = useRouteQuery(productQuery(accountId, workspace.id, productId));
  const tree = useProductSnapshot(treeQuery(accountId, workspace.id, product.id));
  const { view } = useSearch({ from: productRoute });
  const { root, path, current, opened, grouping, group, toggle, select, collapse, activeKey } =
    useTreeSelection(product, tree, view === "settings");
  useProductEntry(accountId, product.id, tree, path.length > 0, workspace.role !== "viewer");
  const release = tree.releases.find((item) => item.id === current.release);
  const allProducts = (
    <Link
      to="/workspaces/$workspaceId"
      params={{ workspaceId: workspace.id }}
      className="inline-flex min-h-11 shrink-0 items-center text-muted hover:text-link hover:underline min-[740px]:min-h-6"
    >
      ← All products
    </Link>
  );
  // A new content pane starts at the top. Keep the same PBI mounted across release changes.
  const detailKey = current.kind === "pbi" ? current.id : current.key;
  return (
    <ListContext value={listOrigin}>
      <RetirementProvider
        owner={workspace.role === "owner"}
        tree={tree}
        key={product.id}
        enabled={workspace.role !== "viewer"}
        scope={{ accountId, workspaceId: workspace.id, productId: product.id }}
        selected={path.map((item) => item.id)}
        home={() => select("product")}
      >
        <RenameProvider
          key={product.id}
          accountId={accountId}
          workspace={workspace}
          tree={tree}
          productId={product.id}
        >
          <CreationDialog
            accountId={accountId}
            workspace={workspace}
            product={product}
            tree={tree}
            current={current}
          />
          <SplitPane
            contentKey={view ? view + "/" + current.key : detailKey}
            explorer={
              <OrderedExplorer
                renderFooter={(close) => (
                  <div className="mt-4 border-t border-divider pt-2">
                    <Link
                      to="/workspaces/$workspaceId/products/$productId"
                      params={{ workspaceId: workspace.id, productId }}
                      search={{ view: "settings" }}
                      hash="product"
                      onClick={close}
                      aria-current={view === "settings" ? "page" : undefined}
                      className="flex min-h-10 w-full items-center gap-2 rounded-md px-2 text-sm text-muted hover:bg-explorer-hover hover:text-foreground aria-current:bg-selection aria-current:text-link"
                    >
                      <SlidersHorizontal size={16} aria-hidden="true" />
                      Product settings
                    </Link>
                    <RecoveryButton />
                  </div>
                )}
                renderProductChoices={(close) => (
                  <ProductChoices
                    workspaceName={workspace.name}
                    accountId={accountId}
                    productId={product.id}
                    workspaceId={workspace.id}
                    close={close}
                  />
                )}
                renderActions={(item, leave) => (
                  <BranchActions
                    item={item}
                    leave={leave}
                    create={workspace.role === "viewer" ? undefined : open}
                  />
                )}
                mobileContext={
                  <>
                    <nav
                      aria-label="Breadcrumb"
                      className="min-w-0 flex-1 truncate"
                      title={path.map((item) => item.name).join(" / ")}
                    >
                      {current.name}
                    </nav>
                    {allProducts}
                  </>
                }
                root={root}
                releases={explorerReleases(tree)}
                onCreate={workspace.role === "viewer" ? undefined : open}
                activeKey={activeKey}
                expandedKeys={opened}
                grouping={grouping}
                onGroupChange={group}
                onToggle={toggle}
                onSelect={select}
                background={tree.background}
                icon={tree.icon}
                subtitle={release ? "Draft " + release.name : "No releases published"}
                onCollapse={collapse}
              />
            }
          >
            <div data-product-navigation>
              <div className="hidden flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-divider pb-2 text-sm min-[740px]:flex">
                <Breadcrumb path={path} select={select} />
                {allProducts}
              </div>
              {scopeAboveHeading(view, path) && <Scope path={path} select={select} />}
            </div>
            {!path.length && (
              <output>That path is unavailable. Select an item in the explorer.</output>
            )}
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
                scopeControls={<Scope inline path={path} select={select} />}
                product={product}
                filters={filters}
                update={update}
                choice={{ measure, setMeasure }}
                accountId={accountId}
                workspace={workspace}
                tree={tree}
                scope={path.at(-1)}
              />
            ) : (
              path.length > 0 && (
                <StructureOrRelease
                  choice={{ measure, setMeasure }}
                  accountId={accountId}
                  workspace={workspace}
                  product={product}
                  tree={tree}
                  current={current}
                  select={select}
                />
              )
            )}
          </SplitPane>
        </RenameProvider>
      </RetirementProvider>
    </ListContext>
  );
}

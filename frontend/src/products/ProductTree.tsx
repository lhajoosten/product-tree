import { productQuery } from "./productQuery";
import { Button } from "../components/Button";
import { skipped, useRouteQuery } from "../api/query";
import { useChangeTree, treeQuery } from "./treeQuery";
import { BackgroundPicker } from "./CardBackground";
import { Estimate } from "./Estimate";
import { PolicyPanel } from "./PolicyPanel";
import { Link, useNavigate, useRouter, useRouterState, useSearch } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { Select } from "../components/Select";
import { PageHeading } from "../PageHeading";
import type { TreeChange } from "../api/tree";
import type { Item, TreeSnapshot, WorkspaceSummary } from "../api/generated/types.gen";
import { useIdentityAction } from "../identity/action";
import { AccessFeedback, ActionFeedback, buttonClass, inputClass } from "../identity/controls";
import { Explorer, Glyph, icons, SplitPane } from "./Explorer";
import { DraftPanel } from "./DraftPanel";
import { Sprint } from "./Sprint";
import { Backlog } from "./Backlog";
import { ReleasePlanner } from "./ReleasePlanner";
import { hierarchy, trail, selectionKey, type Branch } from "./hierarchy";

type Save = (change: TreeChange) => void;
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
  const [name, setName] = useState("");
  const [existing, setExisting] = useState("");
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
          if (name.trim()) save(child(parent, name.trim()));
        }}
      >
        <label className="min-w-0 flex-auto text-sm font-medium">
          <span className="mb-2 block">
            {kind === "pbi" ? "PBI title" : "New " + kind + " name"}
          </span>
          <input
            className={inputClass}
            required
            maxLength={120}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <Button loading={pending === kind} disabled={!name.trim()} className={buttonClass}>
          Create {label}
        </Button>
      </form>
      {choices.length > 0 && (
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (!parent.release || !existing) return;
            save(
              parent.kind === "release"
                ? { kind: "plan_epic", epic_id: existing, release_id: parent.release }
                : { kind: "plan_feature", feature_id: existing, release_id: parent.release },
            );
          }}
        >
          <Select
            label={`Existing ${kind}`}
            required
            value={existing}
            onValueChange={setExisting}
            options={[
              { value: "", label: kind === "epic" ? "Choose an epic" : "Choose a feature" },
              ...choices.map((item) => ({ value: item.id, label: item.name })),
            ]}
          />
          <Button loading={pending === "plan_" + kind} className={buttonClass} disabled={!existing}>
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
  const mutation = useChangeTree(accountId, workspace.id, product.id);
  const action = useIdentityAction();
  function save(change: TreeChange) {
    void action.run(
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
                onClick={() => save({ kind: "icon", icon })}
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
          choose={(background) => save({ kind: "background", background })}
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
  if (item.kind === "pbi") return "Draft";
  return item.count + (item.count === 1 ? " PBI" : " PBIs");
}

function Details(props: DetailProps) {
  const { workspace, tree, current, select } = props;
  const work = current.kind === "pbi" || current.kind === "task";
  return (
    <div className="max-w-3xl">
      <p className="mt-8 mb-2 text-xs font-semibold tracking-widest text-teal-800 uppercase">
        {current.kind === "pbi" ? "Draft PBI" : current.kind}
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
  const style =
    "px-3 py-2 text-sm font-medium rounded-lg text-slate-600 hover:bg-emerald-50 aria-pressed:bg-[#def1e7] aria-pressed:text-teal-900";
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
          className={style}
          aria-pressed={view === value}
          onClick={() =>
            void navigate({
              search: ({ sprint }) => ({ view: value, sprint }),
              hash: true,
              resetScroll: false,
            })
          }
        >
          {name}
        </button>
      ))}{" "}
    </nav>
  );
}

function useTreeSelection(product: Item, tree: TreeSnapshot) {
  const bookmark = useRouterState({ select: (state) => state.location.hash });
  const navigate = useNavigate();
  const hash = selectionKey(tree, bookmark);
  useEffect(() => {
    if (bookmark !== hash) void navigate({ search: true, hash, replace: true, resetScroll: false });
  }, [bookmark, hash, navigate]);
  const byProduct = hash.split("/")[0] === "product";
  const root = useMemo(() => hierarchy(product, tree, byProduct), [product, tree, byProduct]);
  const path = useMemo(() => trail(root, hash), [root, hash]);
  const current = path.at(-1) ?? root;
  const [expanded, setExpanded] = useState(() => ({
    hash,
    keys: new Set([root.key, ...path.map((item) => item.key)]),
  }));
  const opened = expanded.keys;
  function setOpened(keys: Set<string>) {
    setExpanded({ hash, keys });
  }
  if (expanded.hash !== hash)
    setOpened(new Set([...opened, root.key, ...path.map((item) => item.key)]));
  function toggle(key: string) {
    const next = new Set(opened);
    if (!next.delete(key)) next.add(key);
    setOpened(next);
  }
  function select(key: string) {
    if (key === hash) setOpened(new Set([...opened, ...path.map((item) => item.key)]));
    else void navigate({ search: true, hash: key, resetScroll: false });
  }
  return {
    root,
    path,
    current,
    opened,
    toggle,
    select,
    collapse: () => setOpened(new Set([root.key])),
  };
}

export function ProductTree({
  accountId,
  workspace,
  productId,
}: Omit<Props, "tree" | "product"> & { accountId: string; productId: string }) {
  const product = useRouteQuery(productQuery(accountId, workspace.id, productId));
  const tree = useRouteQuery(treeQuery(accountId, workspace.id, product.id));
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

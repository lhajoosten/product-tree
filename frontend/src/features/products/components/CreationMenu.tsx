import { useState } from "react";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { Select } from "@/core/ui/Select";
import { actionButton } from "@/core/ui/controls";
import { useRouteQuery } from "@/core/query/query";
import { treeQuery } from "../lib/tree-query";
import { hierarchy, selectionKey, trail, type Branch } from "../lib/hierarchy";
import type { Item } from "@/api/generated/types.gen";

const kinds = [
  { value: "epic", label: "Epic" },
  { value: "feature", label: "Feature" },
  { value: "pbi", label: "PBI" },
  { value: "task", label: "Task" },
  { value: "release", label: "Release" },
] as const;
type Kind = (typeof kinds)[number]["value"];
const parents = {
  epic: "product",
  feature: "epic",
  pbi: "feature",
  task: "pbi",
  release: "product",
} as const;
const nextKind: Record<Branch["kind"], Kind> = {
  product: "epic",
  unscheduled: "epic",
  release: "epic",
  epic: "feature",
  feature: "pbi",
  pbi: "task",
  task: "task",
};

function parentOptions(root: Branch, kind: Kind) {
  const choices: { value: string; label: string }[] = [];
  function visit(node: Branch, label: string) {
    if (node.kind === parents[kind]) choices.push({ value: node.key, label });
    else if (node.kind !== "pbi")
      for (const child of node.children) visit(child, label + " / " + child.name);
  }
  visit(root, root.name);
  return choices;
}

function resolveParent(root: Branch, requested: Kind) {
  let kind = requested;
  let options = parentOptions(root, kind);
  while (!options.length) {
    const parent = parents[kind];
    if (parent === "product") break;
    kind = parent;
    options = parentOptions(root, kind);
  }
  return { kind, options };
}

type Props = { accountId: string; workspaceId: string; product: Item; initial?: Kind };
function preferredKind(path: Branch[], initial?: Kind) {
  return initial ?? nextKind[path.at(-1)?.kind ?? "product"];
}

export function CreationMenu({ accountId, workspaceId, product, initial }: Props) {
  const tree = useRouteQuery(treeQuery(accountId, workspaceId, product.id));
  const hash = useRouterState({ select: (state) => state.location.hash });
  const navigate = useNavigate({ from: "/workspaces/$workspaceId/products/$productId" });
  const root = hierarchy(product, tree, true);
  const path = trail(root, selectionKey(tree, hash).replace(/^[^/]+/, "product"));
  const [requested, setRequested] = useState<Kind>(preferredKind(path, initial));
  const [selected, setSelected] = useState("");
  const { kind, options } = resolveParent(root, requested);
  const preferred = path.find((node) => node.kind === parents[kind]);
  const parent =
    options.find((option) => option.value === selected)?.value ??
    preferred?.key ??
    options[0].value;
  return (
    <div className="space-y-4 text-sm">
      <Select
        label="Create in Structure"
        options={kinds}
        value={requested}
        onValueChange={(value) => {
          setRequested(value);
          setSelected("");
        }}
      />
      {requested !== kind && (
        <p>Start by creating {kind === "epic" ? "an epic" : "a " + kind} for this work.</p>
      )}
      <Select label="Parent" options={options} value={parent} onValueChange={setSelected} />
      {kind !== "release" && kind !== "task" && (
        <p className="text-muted">
          No release required. Plan it later or create from a release in Structure.
        </p>
      )}
      <button
        type="button"
        className={actionButton()}
        onClick={(event) => {
          event.currentTarget.closest<HTMLElement>("[popover]")?.hidePopover();
          void navigate({ search: { create: kind }, hash: parent });
        }}
      >
        Continue to {kinds.find((option) => option.value === kind)?.label}
      </button>
      <Link
        to="/workspaces/$workspaceId"
        params={{ workspaceId }}
        hash="new-product"
        className="block border-t border-divider pt-3 font-medium text-link"
      >
        New product
      </Link>
    </div>
  );
}

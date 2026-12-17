import { CanRetireProduct, Retiring } from "../lib/retirement";
import { Duplicating } from "../lib/duplicating";
import { Ordering, orderable } from "../lib/ordering";
import { Moving } from "../lib/moving";
import { Renaming, type Named } from "../lib/renaming";
import { useNavigate } from "@tanstack/react-router";
import { type ContextType, useContext, useId, useLayoutEffect, useRef, useState } from "react";
import {
  Archive,
  Trash2,
  Copy,
  ArrowLeftRight,
  Pencil,
  Ellipsis,
  Plus,
  List,
  ChevronRight,
  Users,
} from "@/core/icons";
import type { ExplorerNode, ExplorerProps } from "./Explorer";
import type { Level } from "../lib/hierarchy";

type Command = { label: string; icon: typeof Plus; run: () => void };
type TriggerProps = {
  name: string;
  busy?: boolean;
  commands: readonly Command[];
};

function position(panel: HTMLElement, button: HTMLElement) {
  const rect = button.getBoundingClientRect();
  const { offsetHeight: h, offsetWidth: w } = panel;
  const left = Math.max(8, Math.min(innerWidth - w - 8, rect.right - w));
  const below = rect.bottom + 4;
  const top = Math.max(
    8,
    Math.min(innerHeight - h - 8, below + h + 8 <= innerHeight ? below : rect.top - h - 4),
  );
  panel.style.left = left + "px";
  panel.style.top = top + "px";
}

// Native popovers stay above scroll containers and modal inspectors. These
// are ordinary buttons so Tab and Shift+Tab keep their usual meaning.
function Actions({ name, commands, busy }: TriggerProps) {
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLFieldSetElement>(null);
  const [open, setOpen] = useState(false);
  const id = useId();
  const label = "Actions for " + name;
  useLayoutEffect(() => {
    const menu = panel.current;
    const button = trigger.current;
    if (!open || !menu || !button) return undefined;
    const align = () => position(menu, button);
    align();
    menu.querySelector("button")?.focus({ preventScroll: true });
    window.addEventListener("resize", align);
    window.addEventListener("scroll", align, true);
    return () => {
      window.removeEventListener("resize", align);
      window.removeEventListener("scroll", align, true);
    };
  }, [open]);
  return (
    <>
      <button
        type="button"
        ref={trigger}
        popoverTarget={id}
        title={label}
        aria-label={label}
        aria-expanded={open}
        aria-busy={busy}
        aria-disabled={busy}
        onClick={(event) => {
          if (busy) event.preventDefault();
        }}
        className="grid size-8 shrink-0 place-items-center rounded-md text-muted hover:bg-hover hover:text-link aria-expanded:bg-hover pointer-coarse:size-10"
      >
        <Ellipsis aria-hidden="true" size={17} />
      </button>
      <fieldset
        id={id}
        ref={panel}
        popover="auto"
        aria-label={label}
        onToggle={(e) => setOpen(e.newState === "open")}
        className="fixed inset-auto m-0 min-w-0 max-h-[calc(100dvh-1rem)] w-52 max-w-[calc(100vw-1rem)] overflow-auto rounded-lg border border-divider bg-raised p-1.5 text-sm font-medium text-foreground shadow-lg"
      >
        {open &&
          commands.map(({ label: caption, icon: Icon, run }) => (
            <button
              key={caption}
              type="button"
              className="flex min-h-10 w-full items-center gap-2 rounded-md px-2 text-left hover:bg-hover focus-visible:bg-hover"
              onClick={() => {
                panel.current?.hidePopover();
                trigger.current?.focus({ preventScroll: true });
                run();
              }}
            >
              <Icon size={16} aria-hidden="true" />
              {caption}
            </button>
          ))}
      </fieldset>
    </>
  );
}

export function AccessActions({
  settings,
  name,
  owner,
  rename,
  open,
  busy,
}: {
  name: string;
  owner: boolean;
  settings: boolean;
  rename: () => void;
  open: () => void;
  busy: boolean;
}) {
  const label = owner ? "Manage access" : "My access";
  if (settings)
    return (
      <button
        className="min-h-10 rounded-lg border border-divider px-3 text-sm font-medium hover:bg-hover"
        type="button"
        aria-haspopup="dialog"
        disabled={busy}
        onClick={open}
      >
        {label}
      </button>
    );
  return (
    <Actions
      name={name}
      busy={busy}
      commands={[{ label, icon: Users, run: open }, renameCommand(rename)]}
    />
  );
}

type Target =
  | { kind: "epic" | "feature" | "release" | "unscheduled"; add?: () => void }
  | { kind: "pbi"; openFull?: () => void; rememberRow?: () => void }
  | { kind: "task" };
type Props = Target & {
  id: string;
  name: string;
  itemKey: string;
  visibleIds?: readonly string[];
  leave?: () => void | boolean;
  detail?: boolean;
};
export function BranchActions({
  item,
  create,
  leave,
  detail,
}: {
  item: Pick<ExplorerNode, "id" | "kind" | "key" | "name">;
  create?: ExplorerProps["onCreate"];
  leave?: () => void | boolean;
  detail?: boolean;
}) {
  if (item.kind === "product") return <NameActions item={item} />;
  const common = { id: item.id, name: item.name, itemKey: item.key, leave, detail };
  if (item.kind === "pbi" || item.kind === "task")
    return <ItemActions kind={item.kind} {...common} />;
  const child = children[item.kind];
  return (
    <ItemActions
      kind={item.kind}
      {...common}
      add={
        create
          ? () => {
              leave?.();
              create(child, item.key);
            }
          : undefined
      }
    />
  );
}
const children = { feature: "pbi", epic: "feature", release: "epic", unscheduled: "epic" } as const;
const names: Record<Exclude<Level, "product">, string> = {
  epic: "epic",
  feature: "feature",
  release: "release",
  unscheduled: "unscheduled",
  pbi: "full PBI",
  task: "task",
};
function addCommand(target: Target): Command[] {
  if (!("add" in target) || !target.add) return [];
  const child = children[target.kind];
  return [{ label: "Add " + (child === "pbi" ? "PBI" : child), icon: Plus, run: target.add }];
}
export function ItemActions(props: Props) {
  const navigate = useNavigate({ from: "/workspaces/$workspaceId/products/$productId" });

  function visit(view?: "backlog" | "releases") {
    if (props.leave?.() === false) return;
    void navigate({
      hash: props.itemKey,
      search: ({ sprint, planning, board }) => ({ view, sprint, planning, board }),
    });
  }
  function open() {
    if (props.kind === "pbi") {
      if (props.openFull) {
        props.openFull();
        return;
      }
      props.rememberRow?.();
    }
    visit(props.kind === "release" || props.kind === "unscheduled" ? "releases" : undefined);
  }
  const rename = useContext(Renaming)(props);
  const copy = useContext(Duplicating)(props);
  const retire = useContext(Retiring);
  const order = useContext(Ordering);
  const move = useContext(Moving);
  const commands = addCommand(props);
  if (!props.detail)
    commands.push({ label: "Open " + names[props.kind], icon: ChevronRight, run: open });
  commands.push({ label: "View backlog", icon: List, run: () => visit("backlog") });
  if (rename) commands.push(renameCommand(rename));
  commands.push(...positionCommands(props, move, order));
  const { kind, id } = props;
  if (copy) commands.push(copyCommand(copy));
  addRetirement(commands, retire, { kind, id, name: props.name });
  return <Actions name={props.name} commands={commands} />;
}

function positionCommands(
  props: Props,
  move: ContextType<typeof Moving>,
  order: ContextType<typeof Ordering>,
): Command[] {
  const commands: Command[] = [];
  const { kind, id, name } = props;
  if (move && (kind === "feature" || kind === "pbi" || kind === "task"))
    commands.push({ label: "Move to…", icon: ArrowLeftRight, run: () => move({ kind, id, name }) });
  if (order && orderable(props))
    commands.push({
      label: kind === "pbi" ? "Change priority…" : "Reorder…",
      icon: List,
      run: () => order.open(props, props.visibleIds),
    });
  return commands;
}

function copyCommand(run: () => void): Command {
  return { label: "Duplicate…", icon: Copy, run };
}

function addRetirement(
  commands: Command[],
  retire: ContextType<typeof Retiring>,
  { kind, id }: Named,
) {
  if (retire && kind !== "unscheduled") {
    commands.push({
      label: "Archive…",
      icon: Archive,
      run: () => retire({ target: { kind, id }, state: "archived" }),
    });
    commands.push({
      label: "Delete…",
      icon: Trash2,
      run: () => retire({ target: { kind, id }, state: "trashed" }),
    });
  }
}
function renameCommand(run: () => void): Command {
  return { label: "Rename", icon: Pencil, run };
}
export function NameActions({ item }: { item: Named }) {
  const rename = useContext(Renaming)(item);
  const copy = useContext(Duplicating)(item);
  const commands = rename ? [renameCommand(rename)] : [];
  if (copy) commands.push(copyCommand(copy));
  const owner = useContext(CanRetireProduct);
  const retire = useContext(Retiring);
  if (item.kind === "sprint" || (item.kind === "product" && owner))
    addRetirement(commands, retire, item);
  return commands.length ? <Actions name={item.name} commands={commands} /> : null;
}

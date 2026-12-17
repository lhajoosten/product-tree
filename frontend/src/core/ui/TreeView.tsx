import type { ReactNode, ComponentProps } from "react";
import { tv } from "tailwind-variants";
import { Glyph } from "@/core/icons";

export type TreeViewDrag = Pick<
  ComponentProps<"button">,
  "draggable" | "onDragStart" | "onDragEnd" | "onDragOver" | "onDragLeave" | "onDrop"
>;
export type TreeViewItem<T> = {
  drag?: TreeViewDrag;
  key: string;
  label: string;
  children: readonly T[];
  icon?: ReactNode;
  trailing?: ReactNode;
  emphasized?: boolean;
  labelClassName?: string;
};

// Keys identify occurrences so a shared record can appear under multiple parents.
export type TreeViewItemConnector<T> = (node: T) => TreeViewItem<T>;
export type TreeViewProps<T> = {
  items: readonly NoInfer<T>[];
  connectItem: TreeViewItemConnector<T>;
  activeKey: string | null;
  expandedKeys: ReadonlySet<string>;
  onToggle: (key: string) => void;
  onSelect: (key: string) => void;
};

const branch = tv({
  slots: {
    root: "relative before:absolute before:left-0 before:top-0 before:h-[18px] before:border-l before:border-b before:border-tree-line after:absolute after:left-0 after:top-[18px] after:bottom-0 after:border-l after:border-tree-line last:after:hidden",
    row: "ml-2.5 flex h-9 items-center",
    label:
      "data-[drop]:outline-2 data-[drop]:outline-focus flex-1 p-1 aria-[current=true]:bg-explorer-selection aria-[current=true]:text-selection-ink aria-[current=true]:font-semibold",
    toggle: "w-6 flex-none justify-center text-muted [&[aria-expanded=true]>svg]:rotate-90",
  },
  compoundSlots: [
    {
      slots: ["label", "toggle"],
      class:
        "flex min-h-[30px] min-w-0 cursor-pointer gap-2 rounded-md text-left [&>svg]:flex-none items-center hover:bg-explorer-hover",
    },
  ],
  variants: {
    emphasized: { true: { row: "h-10 font-semibold [&_svg]:text-muted" } },
    leaf: { true: { root: "before:w-[33px]" }, false: { root: "before:w-[11px]" } },
  },
});

export function TreeDisclosure({
  item,
  expandedKeys,
  onToggle,
  className,
}: Pick<TreeViewProps<unknown>, "expandedKeys" | "onToggle"> & {
  item: Pick<TreeViewItem<unknown>, "key" | "label">;
  className: string;
}) {
  const open = expandedKeys.has(item.key);
  return (
    <button
      type="button"
      className={className}
      aria-expanded={open}
      aria-label={(open ? "Collapse " : "Expand ") + item.label}
      onClick={() => onToggle(item.key)}
    >
      <Glyph icon="right" />
    </button>
  );
}

export function TreeView<T>({ items, connectItem, ...nav }: TreeViewProps<T>) {
  return (
    <ul className="pl-[17px] [nav>&]:pl-[7px]">
      {items.map((node) => {
        const item = connectItem(node);
        const { root, row, toggle, label } = branch({
          emphasized: item.emphasized,
          leaf: item.children.length === 0,
        });
        return (
          <li key={item.key} className={root()}>
            <div className={row()}>
              {item.children.length ? (
                <TreeDisclosure
                  item={item}
                  expandedKeys={nav.expandedKeys}
                  onToggle={nav.onToggle}
                  className={toggle()}
                />
              ) : (
                <span className="w-6 flex-none" />
              )}
              <button
                type="button"
                className={label({ class: item.labelClassName })}
                {...item.drag}
                title={item.label}
                aria-current={nav.activeKey === item.key || undefined}
                onClick={() => nav.onSelect(item.key)}
              >
                {item.icon}
                <span className="truncate">{item.label}</span>
              </button>
              {item.trailing}
            </div>
            {item.children.length > 0 && nav.expandedKeys.has(item.key) && (
              <TreeView items={item.children} connectItem={connectItem} {...nav} />
            )}
          </li>
        );
      })}
    </ul>
  );
}

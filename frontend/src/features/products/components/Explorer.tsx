import {
  initialExplorerWidth,
  paneColumns,
  productSplit,
  productContent,
} from "@/core/ui/product-layout";
import { tv } from "tailwind-variants";
import { Glyph } from "@/core/icons";
import { Select } from "@/core/ui/Select";
import { useId, useState } from "react";
import { Artwork } from "./CardBackground";
import type { CardBackground, ProductIcon } from "@/api/generated/types.gen";
import type { ExplorerGrouping, Level } from "@/features/products/lib/hierarchy";

const marks: Record<Level, React.ComponentProps<typeof Glyph>["icon"]> = {
  product: "box",
  release: "box",
  unscheduled: "unscheduled",
  epic: "epic",
  feature: "feature",
  pbi: "pbi",
  task: "task",
};

const explorerStyles = tv({
  slots: {
    resizer:
      "hidden min-[740px]:block w-2 h-auto min-w-0 appearance-none self-stretch border-0 cursor-col-resize touch-none bg-[linear-gradient(to_right,var(--color-explorer)_3px,var(--color-divider)_3px_4px,transparent_4px)] [&:is(:hover,:focus-visible,:active)]:[background:var(--color-selection)] [&::-webkit-slider-thumb]:appearance-none [&::-moz-range-thumb]:opacity-0",
    content: productContent(),
    explorer:
      " min-w-0 bg-explorer pt-2 pr-3 pb-6 pl-4 text-[14px] text-explorer-ink max-[740px]:max-h-[40%] max-[740px]:pr-4 max-[740px]:py-0",
    banner:
      "relative isolate mx-0.5 mt-0.5 mb-[13px] flex h-[108px] overflow-hidden rounded-[10px] bg-[#164d43] has-[[aria-current]]:outline-2 has-[[aria-current]]:outline-offset-1 has-[[aria-current]]:outline-focus",

    title: "flex-1 pb-2.5 text-[16px] tracking-[-0.015em] [&>svg]:mb-[19px]",
    toggle: "w-6 flex-none justify-center [&[aria-expanded=true]>svg]:rotate-90 pb-[22px]",
    collapse: "p-1 items-center hover:bg-explorer-hover",
  },
  compoundSlots: [
    {
      slots: ["explorer", "content"],
      class: "overflow-auto overscroll-contain [scrollbar-width:thin]",
    },
    {
      slots: ["title", "toggle"],
      class:
        "items-end self-stretch px-3.5 leading-[1.35] text-white [text-shadow:0_1px_5px_#06182885] hover:bg-[#ffffff12] focus-visible:outline-2 focus-visible:-outline-offset-3 focus-visible:outline-white",
    },

    {
      slots: ["collapse", "title", "toggle"],
      class:
        "flex min-h-[30px] min-w-0 cursor-pointer gap-2 rounded-md text-left [&>svg]:flex-none",
    },
  ],
});

const branch = tv({
  slots: {
    root: "relative before:absolute before:left-0 before:top-0 before:h-[18px] before:border-l before:border-b before:border-tree-line after:absolute after:left-0 after:top-[18px] after:bottom-0 after:border-l after:border-tree-line last:after:hidden",
    row: "ml-2.5 flex h-9 items-center",
    label:
      "flex-1 p-1 aria-[current=true]:bg-explorer-selection aria-[current=true]:text-selection-ink aria-[current=true]:font-semibold",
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
    kind: {
      product: {},
      release: {},
      unscheduled: {},
      epic: { label: "[&>svg]:text-action" },
      feature: { label: "[&>svg]:text-feature" },
      pbi: { label: "[&>svg]:text-pbi" },
      task: {},
    },
    leaf: { true: { root: "before:w-[33px]" }, false: { root: "before:w-[11px]" } },
  },
  compoundVariants: [
    {
      kind: ["release", "unscheduled"],
      class: { row: "h-10 font-semibold [&_svg]:text-muted" },
    },
  ],
});

export type ExplorerNode = {
  readonly key: string;
  readonly kind: Level;
  readonly name: string;
  readonly children: readonly ExplorerNode[];
};

export type ExplorerProps = {
  root: ExplorerNode;
  icon: ProductIcon;
  background: CardBackground;
  subtitle: string;
  grouping: ExplorerGrouping;
  activeKey: string | null;
  expandedKeys: ReadonlySet<string>;
  onGroupChange: (grouping: ExplorerGrouping) => void;
  onToggle: (key: string) => void;
  onSelect: (key: string) => void;
  onCollapse: () => void;
};

type Navigation = Pick<ExplorerProps, "activeKey" | "expandedKeys" | "onToggle" | "onSelect">;

function Twist({
  item,
  nav,
  className,
}: {
  item: ExplorerNode;
  nav: Navigation;
  className: string;
}) {
  const open = nav.expandedKeys.has(item.key);
  return (
    <button
      className={className}
      aria-expanded={open}
      aria-label={(open ? "Collapse " : "Expand ") + item.name}
      onClick={() => nav.onToggle(item.key)}
    >
      <Glyph icon="right" />
    </button>
  );
}

function Rows({ items, nav }: { items: readonly ExplorerNode[]; nav: Navigation }) {
  return (
    <ul className="pl-[17px] [nav>&]:pl-[7px]">
      {items.map((item) => {
        const { root, row, toggle, label } = branch({
          kind: item.kind,
          leaf: item.children.length === 0,
        });
        return (
          <li key={item.key} className={root()}>
            <div className={row()}>
              {item.children.length ? (
                <Twist item={item} nav={nav} className={toggle()} />
              ) : (
                <span className="w-6 flex-none" />
              )}
              <button
                className={label()}
                title={item.name}
                aria-current={nav.activeKey === item.key || undefined}
                onClick={() => nav.onSelect(item.key)}
              >
                <Glyph icon={marks[item.kind]} />
                <span className="truncate">{item.name}</span>
              </button>
            </div>
            {item.children.length > 0 && nav.expandedKeys.has(item.key) && (
              <Rows items={item.children} nav={nav} />
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function Explorer({
  root,
  icon,
  background,
  subtitle,
  grouping,
  onGroupChange,
  onCollapse,
  ...navigation
}: ExplorerProps) {
  const { explorer: pane, collapse: collapseButton, banner, title, toggle } = explorerStyles();
  const [visible, setVisible] = useState(false);
  const trigger = useId();
  const id = useId();
  function dismiss() {
    setVisible(false);
    document.getElementById(trigger)?.focus({ preventScroll: true });
  }
  const nav = {
    ...navigation,
    onSelect(key: string) {
      if (visible) dismiss();
      navigation.onSelect(key);
    },
  };
  return (
    <aside
      className={pane()}
      ref={(paneElement) => {
        if (!visible || !paneElement) return undefined;
        function escape(event: KeyboardEvent) {
          if (event.key === "Escape" && !event.defaultPrevented) dismiss();
        }
        paneElement.addEventListener("keydown", escape);
        return () => paneElement.removeEventListener("keydown", escape);
      }}
    >
      <button
        id={trigger}
        aria-expanded={visible}
        aria-controls={id}
        onClick={() => setVisible(!visible)}
        className="flex min-h-11 w-full items-center gap-2 text-sm font-semibold min-[740px]:hidden [&[aria-expanded=true]>svg]:rotate-90"
      >
        <Glyph icon="right" />
        Explorer
      </button>
      <div
        id={id}
        data-visible={visible}
        className="max-[740px]:data-[visible=false]:hidden max-[740px]:pb-4"
      >
        <div className="mb-[9px] flex items-center gap-2 text-muted">
          <h2 className="mr-auto text-[11px] font-[750] tracking-[0.1em] uppercase">Explorer</h2>
          <Select
            variant="compact"
            label="Group tree"
            value={grouping}
            onValueChange={onGroupChange}
            options={[
              { value: "release", label: "By release" },
              { value: "product", label: "By product" },
            ]}
          />
          <button
            className={collapseButton()}
            aria-label="Collapse tree"
            title="Collapse tree"
            onClick={onCollapse}
          >
            <Glyph icon="collapse" />
          </button>
        </div>
        <nav aria-label="Product hierarchy">
          <div data-slot="product-banner" className={banner()}>
            <Artwork background={background} />
            <button
              aria-current={nav.activeKey === root.key || undefined}
              className={title()}
              title={root.name}
              onClick={() => nav.onSelect(root.key)}
            >
              <Glyph icon={icon} />
              <span className="min-w-0">
                <strong className="block truncate">{root.name}</strong>
                <small className="block truncate text-[12px] tracking-normal text-[#dbf8ed]">
                  {subtitle}
                </small>
              </span>
            </button>
            <Twist item={root} nav={nav} className={toggle()} />
          </div>
          {nav.expandedKeys.has(root.key) && <Rows items={root.children} nav={nav} />}
        </nav>
      </div>
    </aside>
  );
}

export function SplitPane({
  contentKey,
  explorer,
  children,
}: {
  contentKey: string;
  explorer: React.ReactNode;
  children: React.ReactNode;
}) {
  const { resizer, content } = explorerStyles();
  const [width, setWidth] = useState(initialExplorerWidth);
  function resize(value: number) {
    setWidth(Math.min(520, Math.max(240, Math.round(value))));
  }
  return (
    <div className={productSplit()} style={paneColumns(width)}>
      {explorer}
      <input
        type="range"
        className={resizer()}
        aria-label="Explorer width"
        aria-valuetext={width + " pixels"}
        value={width}
        min={240}
        max={520}
        onChange={(event) => resize(event.currentTarget.valueAsNumber)}
        onPointerDown={(event) => {
          event.preventDefault();
          event.currentTarget.focus({ preventScroll: true });
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId))
            resize(
              event.clientX -
                4 -
                (event.currentTarget.parentElement?.getBoundingClientRect().left ?? 0),
            );
        }}
        onKeyDown={(event) => {
          if (event.key === "Home" || event.key === "End") {
            event.preventDefault();
            resize(event.key === "Home" ? 240 : 520);
          }
          if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
            event.preventDefault();
            resize(width + (event.key === "ArrowLeft" ? -16 : 16));
          }
        }}
      />
      <section key={contentKey} aria-label="Product content" className={content()}>
        {children}
      </section>
    </div>
  );
}

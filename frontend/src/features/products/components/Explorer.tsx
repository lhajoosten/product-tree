import {
  TreeView,
  TreeDisclosure,
  type TreeViewItemConnector,
  type TreeViewDrag,
} from "@/core/ui/TreeView";
import {
  initialExplorerWidth,
  paneColumns,
  productSplit,
  productContent,
} from "@/core/ui/product-layout";
import { tv } from "tailwind-variants";
import { Dropdown } from "@/core/ui/Dropdown";
import { Glyph, Plus, Layers, Box, ArrowLeftRight } from "@/core/icons";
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
      "relative isolate mx-0.5 mt-0.5 mb-[13px] grid grid-cols-[minmax(0,1fr)_2.5rem] h-[108px] overflow-hidden rounded-[10px] bg-[#164d43] ",

    title: "pl-3 pr-0 pb-2.5 text-[16px] tracking-[-0.015em] [&>svg]:mb-[19px]",
    toggle: "justify-center [&[aria-expanded=true]>svg]:rotate-90 pb-[22px]",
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
        "items-end self-stretch leading-[1.35] text-white [text-shadow:0_1px_5px_#06182885] hover:bg-[#ffffff12] focus-visible:outline-2 focus-visible:-outline-offset-3 focus-visible:outline-white",
    },

    {
      slots: ["collapse", "title", "toggle"],
      class:
        "flex min-h-[30px] min-w-0 cursor-pointer gap-2 rounded-md text-left [&>svg]:flex-none",
    },
  ],
});

export type ExplorerNode = {
  readonly id: string;
  readonly key: string;
  readonly kind: Level;
  readonly name: string;
  readonly count: number;
  readonly children: readonly ExplorerNode[];
};

type Create = (kind: "epic" | "feature" | "pbi" | "release", parentKey: string) => void;
type Shortcut = Pick<ExplorerNode, "id" | "key" | "name" | "count">;
export type ExplorerProps = {
  connectDrag?: (item: ExplorerNode) => TreeViewDrag | undefined;
  renderInbox?: (close?: () => void) => React.ReactNode;
  renderFooter?: (close?: () => void) => React.ReactNode;
  mobileContext?: React.ReactNode;
  renderProductChoices: (close: () => void) => React.ReactNode;
  renderActions?: (
    item: Pick<ExplorerNode, "id" | "kind" | "key" | "name">,
    leave?: () => void,
  ) => React.ReactNode;
  releases: readonly Shortcut[];
  onCreate?: Create;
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

const iconTone = tv({
  variants: {
    kind: {
      product: "",
      release: "",
      unscheduled: "",
      epic: "[&>svg]:text-action",
      feature: "[&>svg]:text-feature",
      pbi: "[&>svg]:text-pbi",
      task: "",
    },
  },
});
function Add({ label, run }: { label: string; run: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className="grid size-7 shrink-0 place-items-center rounded text-muted hover:bg-explorer-hover hover:text-link"
      onClick={run}
    >
      <Plus aria-hidden="true" size={14} />
    </button>
  );
}

function Count({ value }: { value: number }) {
  return (
    <span className="shrink-0 text-xs tabular-nums text-muted" aria-label={value + " PBIs"}>
      {value}
    </span>
  );
}

function ScopeButton({
  item,
  active,
  onSelect,
  all = false,
}: {
  item: Shortcut;
  active: string | null;
  onSelect: (key: string) => void;
  all?: boolean;
}) {
  const Icon = all ? Layers : Box;
  const name = all ? "All work" : item.name;
  return (
    <button
      type="button"
      title={name}
      aria-label={name}
      aria-current={active === item.key || undefined}
      className="flex w-full min-w-0 items-center gap-2 rounded-md p-2 text-left hover:bg-explorer-hover aria-[current=true]:bg-explorer-selection aria-[current=true]:font-semibold aria-[current=true]:text-selection-ink"
      onClick={() => onSelect(item.key)}
    >
      <Icon aria-hidden="true" size={15} className="shrink-0" />
      <span className="flex-1 truncate">{name}</span>
      <Count value={item.count} />
    </button>
  );
}

function Scopes({
  root,
  releases,
  grouping,
  renderActions,
  connectDrag,
  onCreate,
  ...nav
}: Pick<
  ExplorerProps,
  | "root"
  | "releases"
  | "grouping"
  | "renderActions"
  | "connectDrag"
  | "onCreate"
  | "onSelect"
  | "onToggle"
  | "expandedKeys"
  | "activeKey"
>) {
  const connectItem: TreeViewItemConnector<ExplorerNode> = (item) => ({
    key: item.key,
    label: item.name,
    drag: connectDrag?.(item),
    children: item.children,
    icon: <Glyph icon={marks[item.kind]} />,
    emphasized: item.kind === "release" || item.kind === "unscheduled",
    labelClassName: iconTone({ kind: item.kind }),
    trailing: (
      <>
        {item.kind !== "pbi" && item.kind !== "task" && <Count value={item.count} />}
        {renderActions?.(item)}
      </>
    ),
  });
  return (
    <div className="mt-2">
      <ScopeButton item={root} active={nav.activeKey} onSelect={nav.onSelect} all />
      {grouping === "product" && (
        <>
          <TreeView items={root.children} connectItem={connectItem} {...nav} />
          {onCreate && (
            <button
              className="flex min-h-9 items-center gap-2 px-2 text-muted hover:text-link"
              onClick={() => onCreate("epic", root.key)}
            >
              <Plus aria-hidden="true" size={14} />
              Add epic
            </button>
          )}
        </>
      )}
      <div className="mt-3 flex items-center justify-between border-t border-divider py-2 text-muted">
        <h3 className="text-[11px] font-semibold tracking-widest uppercase">Releases</h3>
        {onCreate && <Add label="Add release" run={() => onCreate("release", root.key)} />}
      </div>
      {grouping === "release" ? (
        <TreeView items={root.children} connectItem={connectItem} {...nav} />
      ) : (
        releases.map((item) => (
          <div className="flex items-center" key={item.key}>
            <ScopeButton item={item} active={nav.activeKey} onSelect={nav.onSelect} />
            {renderActions?.({ ...item, kind: "release" })}
          </div>
        ))
      )}
    </div>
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
  releases,
  onCreate,
  renderInbox,
  renderFooter,
  mobileContext,
  renderProductChoices,
  renderActions,
  connectDrag,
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
  function create(kind: Parameters<Create>[0], key: string) {
    if (visible) dismiss();
    onCreate?.(kind, key);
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
        const escape = (event: KeyboardEvent) => {
          if (
            event.key === "Escape" &&
            !event.defaultPrevented &&
            !paneElement.querySelector(":popover-open")
          )
            dismiss();
        };
        paneElement.addEventListener("keydown", escape);
        return () => paneElement.removeEventListener("keydown", escape);
      }}
    >
      <div className="flex items-center gap-2 text-sm min-[740px]:hidden">
        <button
          id={trigger}
          aria-expanded={visible}
          aria-controls={id}
          onClick={() => setVisible(!visible)}
          className="flex min-h-11 shrink-0 items-center gap-1 font-semibold [&[aria-expanded=true]>svg]:rotate-90"
        >
          <Glyph icon="right" />
          Explorer
        </button>
        {mobileContext}
      </div>
      <div
        id={id}
        data-visible={visible}
        className="min-[740px]:flex min-[740px]:min-h-full min-[740px]:flex-col max-[740px]:data-[visible=false]:hidden max-[740px]:pb-4"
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
        <nav aria-label="Product hierarchy" className="flex flex-1 flex-col">
          <div data-slot="product-banner" className={banner({ className: "shrink-0" })}>
            <div
              aria-hidden="true"
              className="absolute inset-0 -z-10 overflow-hidden [&>img]:aspect-[5/2] [&>img]:min-w-[270px] [&>img]:h-auto [&>img]:left-2/3 [&>img]:-translate-x-2/3 [&>img]:top-1/4 [&>img]:-translate-y-1/4 after:absolute after:inset-0 after:-z-10 after:bg-linear-to-t after:from-black/70 after:to-transparent after:to-70%"
            >
              <Artwork background={background} />
            </div>

            <Dropdown
              label={"Switch product, " + root.name}
              triggerClassName={title()}
              trigger={
                <>
                  <Glyph icon={icon} />
                  <span className="min-w-0">
                    <strong className="flex items-center gap-1">
                      <span className="truncate">{root.name}</span>
                      <ArrowLeftRight className="shrink-0" size={14} aria-hidden="true" />
                    </strong>
                    <small className="block truncate text-[12px] tracking-normal text-[#dbf8ed]">
                      {subtitle}
                    </small>
                  </span>
                </>
              }
              panelClassName="fixed top-[min(14rem,40dvh)] left-4 m-0 max-h-[50dvh] w-[min(18rem,calc(100vw-2.5rem))] text-foreground supports-[position-area:bottom]:[position-area:bottom_span-right] supports-[position-area:bottom]:inset-auto supports-[position-area:bottom]:mt-1 supports-[position-area:bottom]:justify-self-start [position-try-fallbacks:flip-block]"
            >
              {renderProductChoices(() => {
                if (visible) dismiss();
              })}
            </Dropdown>
            <TreeDisclosure
              item={{ key: root.key, label: root.name }}
              expandedKeys={nav.expandedKeys}
              onToggle={nav.onToggle}
              className={toggle()}
            />
          </div>
          {renderInbox?.(visible ? dismiss : undefined)}
          {nav.expandedKeys.has(root.key) && (
            <Scopes
              root={root}
              releases={releases}
              grouping={grouping}
              connectDrag={connectDrag}
              onCreate={onCreate && create}
              renderActions={(item) => renderActions?.(item, visible ? dismiss : undefined)}
              {...nav}
            />
          )}
          <div className="mt-auto">{renderFooter?.(visible ? dismiss : undefined)}</div>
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
      <section
        data-product-content
        key={contentKey}
        aria-label="Product content"
        className={content()}
      >
        {children}
      </section>
    </div>
  );
}

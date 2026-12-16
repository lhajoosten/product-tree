import { Select } from "../../../core/components/Select";
import { useState } from "react";
import { Artwork } from "./CardBackground";
import type { CardBackground, ProductIcon } from "../../../api/generated/types.gen";
import type { Branch, Level } from "../lib/hierarchy";

export const icons: ProductIcon[] = ["box", "chef", "book", "leaf", "code", "star"];
const paths = {
  box: "M3 7l9-5 9 5v10l-9 5-9-5z M3 7l9 5 9-5 M12 12v10 M7.5 4.5l9 5",
  chef: "M5 15a5 5 0 0 1 2-10 6 6 0 0 1 10 0 5 5 0 0 1 2 10v6H5z M5 17h14",
  leaf: "M20 3C14 7 3 2 4 14a7 7 0 0 0 11 5c6-3 6-10 5-16z M3 22l11-11",
  code: "M7 6l-6 6 6 6M17 6l6 6-6 6M14 3l-4 18",
  star: "M12 2l3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z",
  book: "M12 6Q7 3 2 5v15q5-2 10 1 5-3 10-1V5q-5-2-10 1v15",
  epic: "M14 2 3 14h8l-1 8 11-13h-8z",
  feature: "m12 2 10 5-10 5L2 7z M2 12l10 5 10-5 M2 17l10 5 10-5",
  task: "M4 4h16v16H4z M8 12l3 3 5-6",
  pbi: "M5 3h14v18H5z M9 8h6 M9 12h6 M9 16h3",
  unscheduled: "M3 4h18v16H3z M7 2v4 M17 2v4 M3 9h18 M9 15h6",
  right: "m9 6 6 6-6 6",
  collapse: "m6 3 6 6 6-6M6 21l6-6 6 6",
};
const marks: Record<Level, keyof typeof paths> = {
  product: "box",
  release: "box",
  unscheduled: "unscheduled",
  epic: "epic",
  feature: "feature",
  pbi: "pbi",
  task: "task",
};

export function Glyph({ icon }: { icon: keyof typeof paths }) {
  return (
    <svg
      aria-hidden="true"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      <path d={paths[icon]} />
    </svg>
  );
}

type Navigation = {
  active: string;
  opened: Set<string>;
  toggle: (key: string) => void;
  select: (key: string) => void;
};

function Twist({ item, nav }: { item: Branch; nav: Navigation }) {
  const open = nav.opened.has(item.key);
  return (
    <button
      className="twist"
      aria-expanded={open}
      aria-label={(open ? "Collapse " : "Expand ") + item.name}
      onClick={() => nav.toggle(item.key)}
    >
      <Glyph icon="right" />
    </button>
  );
}

function Rows({ items, nav }: { items: Branch[]; nav: Navigation }) {
  return (
    <ul>
      {items.map((item) => (
        <li key={item.key}>
          <div className={"branch " + item.kind}>
            {item.children.length ? <Twist item={item} nav={nav} /> : <span className="twist" />}
            <button
              title={item.name}
              aria-current={nav.active === item.key || undefined}
              onClick={() => nav.select(item.key)}
            >
              <Glyph icon={marks[item.kind]} />
              <span className="truncate">{item.name}</span>
            </button>
          </div>
          {item.children.length > 0 && nav.opened.has(item.key) && (
            <Rows items={item.children} nav={nav} />
          )}
        </li>
      ))}
    </ul>
  );
}

export function Explorer({
  root,
  nav,
  icon,
  background,
  subtitle,
  collapse,
}: {
  root: Branch;
  nav: Navigation;
  icon: ProductIcon;
  background: CardBackground;
  subtitle: string;
  collapse: () => void;
}) {
  return (
    <aside className="explorer">
      <div className="explorer-head">
        <h2>Explorer</h2>
        <Select
          variant="compact"
          label="Group tree"
          value={root.key === "product" ? "product" : ""}
          onValueChange={nav.select}
          options={[
            { value: "", label: "By release" },
            { value: "product", label: "By product" },
          ]}
        />
        <button aria-label="Collapse tree" title="Collapse tree" onClick={collapse}>
          <Glyph icon="collapse" />
        </button>
      </div>
      <nav aria-label="Product hierarchy">
        <div className="banner">
          <Artwork background={background} />
          <button
            aria-current={nav.active === root.key || undefined}
            title={root.name}
            onClick={() => nav.select(root.key)}
          >
            <Glyph icon={icon} />
            <span className="min-w-0">
              <strong className="block truncate">{root.name}</strong>
              <small className="block truncate">{subtitle}</small>
            </span>
          </button>
          <Twist item={root} nav={nav} />
        </div>
        {nav.opened.has(root.key) && <Rows items={root.children} nav={nav} />}
      </nav>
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
  const [width, setWidth] = useState(294);
  function resize(value: number) {
    setWidth(Math.min(520, Math.max(240, Math.round(value))));
  }
  return (
    <div
      className="split-pane"
      style={{ gridTemplateColumns: "min(" + width + "px, 52%) 8px minmax(0,1fr)" }}
    >
      {explorer}
      <input
        type="range"
        className="resizer"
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
        key={contentKey}
        aria-label="Product content"
        className="min-w-0 wrap-anywhere px-5 py-5 lg:px-10"
      >
        {children}
      </section>
    </div>
  );
}

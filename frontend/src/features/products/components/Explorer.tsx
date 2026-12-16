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

const control =
  "flex min-h-[30px] min-w-0 cursor-pointer gap-2 rounded-md text-left [&>svg]:flex-none";
const rowControl = control + " items-center hover:bg-[#e2eee8]";
const bannerControl =
  control +
  " items-end self-stretch px-3.5 leading-[1.35] text-white [text-shadow:0_1px_5px_#06182885] hover:bg-[#ffffff12] focus-visible:outline-2 focus-visible:-outline-offset-3 focus-visible:outline-white";
const scroll = "overflow-auto overscroll-contain [scrollbar-width:thin]";
const slots = {
  pane: "flex h-full flex-col min-[740px]:grid min-[740px]:grid-rows-[minmax(0,1fr)]",
  resizer:
    "hidden min-[740px]:block w-2 h-auto min-w-0 appearance-none self-stretch border-0 cursor-col-resize touch-none bg-[linear-gradient(to_right,#f5f9f6_3px,#d2e0d9_3px_4px,transparent_4px)] [&:is(:hover,:focus-visible,:active)]:[background:#b4dbcd] [&::-webkit-slider-thumb]:appearance-none [&::-moz-range-thumb]:opacity-0",
  content: scroll + " min-w-0 flex-1 wrap-anywhere px-5 py-5 lg:px-10",
  explorer:
    scroll +
    " min-w-0 bg-[#f5f9f6] pt-2 pr-3 pb-6 pl-4 text-[14px] text-[#162f37] max-[740px]:max-h-[40%] max-[740px]:pr-4",
  banner:
    "relative isolate mx-0.5 mt-0.5 mb-[13px] flex h-[108px] overflow-hidden rounded-[10px] bg-[#164d43] has-[[aria-current]]:outline-2 has-[[aria-current]]:outline-offset-1 has-[[aria-current]]:outline-[#148269]",
  title: bannerControl + " flex-1 pb-2.5 text-[16px] tracking-[-0.015em] [&>svg]:mb-[19px]",
  twist: "w-6 flex-none justify-center [&[aria-expanded=true]>svg]:rotate-90",
  connector:
    "relative before:absolute before:left-0 before:top-0 before:h-[18px] before:border-l before:border-b before:border-[#bfcec8] after:absolute after:left-0 after:top-[18px] after:bottom-0 after:border-l after:border-[#bfcec8] last:after:hidden",
  branch: "ml-2.5 flex items-center",
  label:
    rowControl +
    " flex-1 p-1 aria-[current=true]:bg-[#d6eee3] aria-[current=true]:text-[#075e48] aria-[current=true]:font-semibold",
};

const levelStyles: Record<Level, string> = {
  product: "",
  release: "",
  unscheduled: "",
  epic: "[&>svg]:text-[#087d68]",
  feature: "[&>svg]:text-[#4367a1]",
  pbi: "[&>svg]:text-[#965924]",
  task: "",
};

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
      className={
        slots.twist +
        " " +
        (item.kind === "product" ? bannerControl + " pb-[22px]" : rowControl + " text-[#536963]")
      }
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
    <ul className="pl-[17px] [nav>&]:pl-[7px]">
      {items.map((item) => (
        <li
          key={item.key}
          className={
            slots.connector + (item.children.length ? " before:w-[11px]" : " before:w-[33px]")
          }
        >
          <div
            className={
              slots.branch +
              (item.kind === "release" || item.kind === "unscheduled"
                ? " h-10 font-semibold [&_svg]:text-[#576e77]"
                : " h-9")
            }
          >
            {item.children.length ? (
              <Twist item={item} nav={nav} />
            ) : (
              <span className="w-6 flex-none" />
            )}
            <button
              className={slots.label + " " + levelStyles[item.kind]}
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
    <aside className={slots.explorer}>
      <div className="mb-[9px] flex items-center gap-2 text-[#45615b]">
        <h2 className="mr-auto text-[11px] font-[750] tracking-[0.1em] uppercase">Explorer</h2>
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
        <button
          className={rowControl + " p-1"}
          aria-label="Collapse tree"
          title="Collapse tree"
          onClick={collapse}
        >
          <Glyph icon="collapse" />
        </button>
      </div>
      <nav aria-label="Product hierarchy">
        <div data-slot="product-banner" className={slots.banner}>
          <Artwork background={background} />
          <button
            aria-current={nav.active === root.key || undefined}
            className={slots.title}
            title={root.name}
            onClick={() => nav.select(root.key)}
          >
            <Glyph icon={icon} />
            <span className="min-w-0">
              <strong className="block truncate">{root.name}</strong>
              <small className="block truncate text-[12px] tracking-normal text-[#dbf8ed]">
                {subtitle}
              </small>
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
      className={slots.pane}
      style={{ gridTemplateColumns: "min(" + width + "px, 52%) 8px minmax(0,1fr)" }}
    >
      {explorer}
      <input
        type="range"
        className={slots.resizer}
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
      <section key={contentKey} aria-label="Product content" className={slots.content}>
        {children}
      </section>
    </div>
  );
}

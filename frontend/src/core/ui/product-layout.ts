import { tv } from "tailwind-variants";

// Keep the initial pane geometry identical while the route is pending.
export const initialExplorerWidth = 294;
export const productSplit = tv({
  base: "flex h-full flex-col min-[740px]:grid min-[740px]:grid-rows-[minmax(0,1fr)]",
});
export function paneColumns(width = initialExplorerWidth) {
  return { gridTemplateColumns: "min(" + width + "px, 52%) 8px minmax(0,1fr)" };
}
export const productContent = tv({ base: "min-w-0 flex-1 wrap-anywhere px-5 py-5 lg:px-10" });
export const productBody = tv({
  variants: {
    list: { true: "mt-6 max-w-4xl", false: "mt-8 max-w-3xl" },
    work: { true: "max-w-6xl" },
  },
});

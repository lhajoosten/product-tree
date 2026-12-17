import { tv } from "tailwind-variants";

// Keep the initial pane geometry identical while the route is pending.
export const initialExplorerWidth = 294;
export const productSplit = tv({
  base: "flex h-full flex-col min-[740px]:grid min-[740px]:grid-rows-[minmax(0,1fr)]",
});
export function paneColumns(width = initialExplorerWidth) {
  return { gridTemplateColumns: "min(" + width + "px, 52%) 8px minmax(0,1fr)" };
}
export const productContent = tv({
  base: "min-w-0 flex-1 wrap-anywhere px-5 pt-3 pb-6 min-[1200px]:px-10",
});
// Keep working surfaces fluid. Only the two-column document view has a reading limit.
export const productBody = tv({
  base: "mt-5 min-w-0 [&_h1]:tracking-[-0.035em]",
  variants: { work: { true: "max-w-6xl" } },
});
export const productHeading = tv({
  base: "flex min-h-11 flex-wrap items-center justify-between gap-2",
});

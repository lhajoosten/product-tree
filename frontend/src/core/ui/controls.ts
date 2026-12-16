import { tv } from "tailwind-variants";

export const actionButton = tv({
  base: "rounded-md px-control-x py-control-y disabled:opacity-60",
  variants: {
    tone: {
      primary: "bg-action text-sm font-medium text-white hover:bg-action-hover",
      secondary: "border border-stone-300 bg-surface text-sm font-medium hover:bg-stone-100",
      danger: "bg-red-800 font-semibold text-white",
    },
  },
  defaultVariants: { tone: "primary" },
});
export const controlInput = tv({
  base: "w-full rounded-md border border-stone-400 bg-surface px-control-x py-control-y text-sm",
});

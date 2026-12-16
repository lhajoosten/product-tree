import { tv } from "tailwind-variants";

export const actionButton = tv({
  base: "rounded-md px-control-x py-control-y disabled:opacity-60",
  variants: {
    tone: {
      primary: "bg-action text-sm font-medium text-on-action hover:bg-action-hover",
      secondary: "border border-divider bg-surface text-sm font-medium hover:bg-hover",
      danger: "bg-danger font-semibold text-on-action",
    },
  },
  defaultVariants: { tone: "primary" },
});
export const controlInput = tv({
  base: "w-full rounded-md border border-input bg-surface px-control-x py-control-y text-sm",
});

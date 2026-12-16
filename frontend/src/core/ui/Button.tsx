import type { ComponentProps } from "react";
import { tv, type VariantProps } from "tailwind-variants";

const button = tv({
  slots: {
    root: "relative",
    label: "inline-flex items-center justify-center gap-[inherit] align-middle",
    indicator: "absolute inset-0 grid place-items-center",
  },
  variants: { loading: { true: { label: "opacity-0" } } },
});

type Props = ComponentProps<"button"> & VariantProps<typeof button>;

export function Spinner() {
  return (
    <span
      aria-hidden="true"
      className="inline-block size-4 rounded-full border-2 border-current border-r-transparent motion-safe:animate-spin"
    />
  );
}

export function Button({ loading = false, disabled, children, className, ...props }: Props) {
  const { root, label, indicator } = button({ loading });
  // A focusable aria-disabled control (e.g. moving a backlog row) must keep its focus.
  const focusable = props["aria-disabled"] !== undefined;
  return (
    <button
      {...props}
      className={root({ className })}
      disabled={disabled || (loading && !focusable)}
      aria-disabled={loading && focusable ? true : props["aria-disabled"]}
      aria-busy={loading || undefined}
      onClick={loading ? (event) => event.preventDefault() : props.onClick}
    >
      <span className={label()}>{children}</span>
      {loading && (
        <span className={indicator()}>
          <Spinner />
        </span>
      )}
    </button>
  );
}

import type { ComponentProps } from "react";

type Props = ComponentProps<"button"> & { loading?: boolean };

export function Spinner() {
  return (
    <span
      aria-hidden="true"
      className="inline-block size-4 rounded-full border-2 border-current border-r-transparent motion-safe:animate-spin"
    />
  );
}

export function Button({ loading = false, disabled, children, className = "", ...props }: Props) {
  // A focusable aria-disabled control (e.g. moving a backlog row) must keep its focus.
  const focusable = props["aria-disabled"] !== undefined;
  return (
    <button
      {...props}
      className={"loading-button " + className}
      disabled={disabled || (loading && !focusable)}
      aria-disabled={loading && focusable ? true : props["aria-disabled"]}
      aria-busy={loading || undefined}
      onClick={loading ? (event) => event.preventDefault() : props.onClick}
    >
      <span className="inline-flex items-center justify-center gap-[inherit] align-middle">
        {children}
      </span>
      {loading && (
        <span className="absolute inset-0 grid place-items-center">
          <Spinner />
        </span>
      )}
    </button>
  );
}

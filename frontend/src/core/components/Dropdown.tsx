import { useId, useState, type ReactNode } from "react";

export function Chevron({ direction = "down" }: { direction?: "down" | "right" }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      className={"size-4 shrink-0 text-[#517761] " + (direction === "right" ? "-rotate-90" : "")}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="m4 6 4 4 4-4" />
    </svg>
  );
}

type DropdownProps = {
  label: string;
  trigger: ReactNode;
  children: ReactNode;
  panelClassName: string;
};

// Use a disclosure for actions and links so Tab, Escape and focus restoration stay native.
export function Dropdown({ label, trigger, children, panelClassName }: DropdownProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-label={label}
        popoverTarget={id}
        className="flex min-h-11 max-w-full items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-emerald-50 focus-visible:bg-emerald-50 sm:px-3"
      >
        {trigger}
      </button>
      <div
        id={id}
        popover="auto"
        onBeforeToggle={(event) => {
          if (event.newState === "open") setOpen(true);
        }}
        onToggle={(event) => {
          if (event.newState === "closed") setOpen(false);
        }}
        className={
          "absolute inset-auto max-h-[70dvh] overflow-y-auto rounded-lg border border-[#d7e4dc] bg-white p-3 shadow-lg " +
          panelClassName
        }
      >
        {open && children}
      </div>
    </>
  );
}

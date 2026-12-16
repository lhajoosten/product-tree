import { tv } from "tailwind-variants";
import { useId, useState, type ReactNode } from "react";

const disclosure = tv({
  slots: {
    root: "flex min-h-11 max-w-full items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-emerald-50 focus-visible:bg-emerald-50 sm:px-3",
    panel:
      "absolute inset-auto max-h-[70dvh] overflow-y-auto rounded-lg border border-divider bg-surface p-3 shadow-lg",
  },
});
type DropdownProps = {
  label: string;
  trigger: ReactNode;
  children: ReactNode;
  panelClassName: string;
};

// Use a disclosure for actions and links so Tab, Escape and focus restoration stay native.
export function Dropdown({ label, trigger, children, panelClassName }: DropdownProps) {
  const { root, panel } = disclosure();
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" aria-label={label} popoverTarget={id} className={root()}>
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
        className={panel({ className: panelClassName })}
      >
        {open && children}
      </div>
    </>
  );
}

import { tv } from "tailwind-variants";
import { useId, useState, type ReactNode } from "react";

const disclosure = tv({
  slots: {
    root: "",
    panel:
      "absolute inset-auto max-h-[70dvh] overflow-y-auto rounded-lg border border-divider bg-surface p-3 shadow-lg",
  },
  variants: {
    custom: {
      false: {
        root: "flex min-h-11 max-w-full items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-hover focus-visible:bg-hover sm:px-3",
      },
    },
  },
});
type DropdownProps = {
  label: string;
  trigger: ReactNode;
  triggerClassName?: string;
  children: ReactNode;
  panelClassName: string;
};

// Use a disclosure for actions and links so Tab, Escape and focus restoration stay native.
export function Dropdown({
  label,
  trigger,
  triggerClassName,
  children,
  panelClassName,
}: DropdownProps) {
  const { root, panel } = disclosure({ custom: !!triggerClassName });
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-label={label}
        popoverTarget={id}
        className={root({ className: triggerClassName })}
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
        className={panel({ className: panelClassName })}
      >
        {open && children}
      </div>
    </>
  );
}

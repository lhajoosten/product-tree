import { Button as AriaButton } from "react-aria-components";
import type { ReactNode } from "react";
import { tv } from "tailwind-variants";

const iconButton = tv({
  base: "grid size-9 place-items-center rounded-lg hover:bg-emerald-100 focus-visible:outline-focus disabled:opacity-60",
});

type Props = { label: string; children: ReactNode; onPress: () => void; disabled?: boolean };

export function IconButton({ label, children, onPress, disabled }: Props) {
  return (
    <AriaButton
      type="button"
      aria-label={label}
      onPress={onPress}
      isDisabled={disabled}
      className={iconButton()}
    >
      {children}
    </AriaButton>
  );
}

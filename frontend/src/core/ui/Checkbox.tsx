import type { ReactNode } from "react";

type Props = {
  children: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
};

export function Checkbox({ children, checked, onChange, disabled }: Props) {
  return (
    <label className="flex items-baseline gap-2 text-sm">
      <input
        type="checkbox"
        className="accent-action"
        disabled={disabled}
        checked={checked}
        onChange={(event) => onChange(event.currentTarget.checked)}
      />
      {children}
    </label>
  );
}

import { useId, type ReactNode } from "react";

type Props = {
  children: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  onBlur?: () => void;
  error?: string;
};

export function Checkbox({ children, checked, onChange, disabled, onBlur, error }: Props) {
  const id = useId();
  return (
    <>
      <label className="flex items-baseline gap-2 text-sm">
        <input
          type="checkbox"
          onBlur={onBlur}
          aria-invalid={!!error || undefined}
          aria-describedby={error ? id : undefined}
          className="accent-action"
          disabled={disabled}
          checked={checked}
          onChange={(event) => onChange(event.currentTarget.checked)}
        />
        {children}
      </label>
      {error && (
        <span role="alert" id={id} className="text-sm text-red-800">
          {error}
        </span>
      )}
    </>
  );
}

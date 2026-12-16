import { ChevronDown } from "../icons";
import { useId, type ComponentPropsWithoutRef } from "react";

export type SelectOption<T extends string> = {
  value: T;
  label: string;
  disabled?: boolean;
};

type SelectProps<T extends string> = Pick<
  ComponentPropsWithoutRef<"select">,
  "aria-describedby" | "name" | "disabled" | "required"
> & {
  label: string;
  options: readonly SelectOption<T>[];
  value: NoInfer<T>;
  onValueChange: (value: NoInfer<T>) => void;
  variant?: "field" | "compact";
};

// Resolve the DOM string against the supplied options to preserve literal value types.
export function Select<const T extends string>({
  label,
  options,
  value,
  onValueChange,
  variant = "field",
  ...attributes
}: SelectProps<T>) {
  const id = useId();
  const compact = variant === "compact";
  return (
    <label
      htmlFor={id}
      className={compact ? "inline-flex min-w-0" : "block min-w-0 flex-auto text-sm font-medium"}
    >
      <span className={compact ? "sr-only" : "block mb-2"}>{label}</span>
      <span className="relative flex w-full min-w-0 items-center">
        <select
          id={id}
          {...attributes}
          value={value}
          onChange={(event) => {
            const selected = options.find((option) => option.value === event.currentTarget.value);
            if (selected && !selected.disabled) onValueChange(selected.value);
          }}
          className={
            compact
              ? "min-h-[30px] min-w-0 cursor-pointer appearance-none rounded-md bg-transparent text-[13px] py-1 pr-5 pl-1 hover:bg-emerald-50"
              : "w-full min-w-0 appearance-none rounded-md border border-stone-400 bg-white py-2 pr-9 pl-3 text-sm disabled:opacity-60"
          }
        >
          {options.map((option) => (
            <option key={option.value} value={option.value} disabled={option.disabled}>
              {option.label}
            </option>
          ))}
        </select>
        <span className={"pointer-events-none absolute " + (compact ? "right-0" : "right-3")}>
          <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-[#517761]" />
        </span>
      </span>
    </label>
  );
}

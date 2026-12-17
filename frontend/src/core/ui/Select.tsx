import { tv } from "tailwind-variants";
import { ChevronDown } from "@/core/icons";
import { useId, type ComponentPropsWithoutRef } from "react";

export type SelectOption<T extends string> = {
  value: T;
  label: string;
  disabled?: boolean;
};

const select = tv({
  slots: {
    root: "min-w-0",
    label: "",
    control: "min-w-0 appearance-none rounded-md focus-visible:outline-offset-0",
    indicator: "pointer-events-none absolute",
  },
  variants: {
    variant: {
      field: {
        root: "block flex-auto text-sm font-medium",
        label: "mb-2 block",
        control: "w-full border border-input bg-surface py-2 pr-9 pl-3 text-sm disabled:opacity-60",
        indicator: "right-3",
      },
      picker: {
        root: "inline-flex max-w-full",
        label: "sr-only",
        control:
          "min-h-10 max-w-full truncate cursor-pointer rounded-lg border border-divider bg-surface py-2 pl-3 pr-9 text-sm hover:bg-hover",
        indicator: "right-3",
      },
      compact: {
        root: "inline-flex max-w-full",
        label: "sr-only",
        control:
          "min-h-[30px] max-w-full truncate cursor-pointer bg-transparent text-[13px] py-1 pr-5 pl-1 hover:bg-hover",
        indicator: "right-0",
      },
    },
  },
});

type SelectProps<T extends string> = Pick<
  ComponentPropsWithoutRef<"select">,
  "aria-describedby" | "name" | "disabled" | "required"
> & {
  label: string;
  options: readonly SelectOption<T>[];
  value: NoInfer<T>;
  onValueChange: (value: NoInfer<T>) => void;
  variant?: "field" | "compact" | "picker";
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
  const { root, label: caption, control, indicator } = select({ variant });
  return (
    <label htmlFor={id} className={root()}>
      <span className={caption()}>{label}</span>
      <span className="relative flex w-full min-w-0 items-center">
        <select
          id={id}
          {...attributes}
          value={value}
          onChange={(event) => {
            const selected = options.find((option) => option.value === event.currentTarget.value);
            if (selected && !selected.disabled) onValueChange(selected.value);
          }}
          className={control()}
        >
          {options.map((option) => (
            <option
              className="bg-surface text-foreground"
              key={option.value}
              value={option.value}
              disabled={option.disabled}
            >
              {option.label}
            </option>
          ))}
        </select>
        <span className={indicator()}>
          <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted" />
        </span>
      </span>
    </label>
  );
}

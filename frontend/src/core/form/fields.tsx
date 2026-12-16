import type { ComponentProps } from "react";
import { TextField } from "../ui/TextField";
import { Checkbox } from "../ui/Checkbox";

type Field<T> = {
  name: string;
  state: { value: T; meta: { errors: readonly unknown[] } };
  handleChange: (value: T) => void;
  handleBlur: () => void;
};

function message(problem: unknown) {
  if (typeof problem === "string") return problem;
  if (
    problem &&
    typeof problem === "object" &&
    "message" in problem &&
    typeof problem.message === "string"
  )
    return problem.message;
  return undefined;
}

// Pass the inferred field directly so mismatched value types fail at the binding site.
export function FormTextField({
  field,
  ...props
}: Omit<ComponentProps<typeof TextField>, "name" | "value" | "onChange" | "onBlur"> & {
  field: Field<string>;
}) {
  return (
    <TextField
      {...props}
      name={field.name}
      value={field.state.value}
      onChange={field.handleChange}
      onBlur={field.handleBlur}
      error={props.error ?? message(field.state.meta.errors[0])}
    />
  );
}

export function FormCheckbox({
  field,
  ...props
}: Omit<ComponentProps<typeof Checkbox>, "checked" | "onChange" | "onBlur"> & {
  field: Field<boolean>;
}) {
  return (
    <Checkbox
      {...props}
      checked={field.state.value}
      onChange={field.handleChange}
      onBlur={field.handleBlur}
      error={props.error ?? message(field.state.meta.errors[0])}
    />
  );
}

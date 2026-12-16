import { TextField as AriaTextField, Input, Label, Text, TextArea } from "react-aria-components";
import { tv } from "tailwind-variants";

const field = tv({
  slots: {
    root: "min-w-0 flex-auto text-sm font-medium",
    control:
      "block w-full rounded-md border border-stone-400 bg-surface px-3 py-2 text-sm disabled:opacity-60 aria-invalid:border-red-700",
    message: "block mt-1 text-red-800",
  },
  variants: {
    multiline: { true: { control: "mt-1 resize-y font-normal" }, false: { control: "mt-2" } },
  },
});

type Props = {
  label: string;
  name?: string;
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  disabled?: boolean;
  required?: boolean;
  maxLength?: number;
  error?: string;
  description?: string;
  multiline?: boolean;
};
export function TextField({
  label,
  name,
  value,
  onChange,
  onBlur,
  disabled,
  required,
  maxLength,
  error,
  description,
  multiline = false,
}: Props) {
  const { root, control, message } = field({ multiline });
  return (
    <AriaTextField
      className={root()}
      name={name}
      value={value}
      onChange={onChange}
      onBlur={onBlur}
      isRequired={required}
      isDisabled={disabled}
      isInvalid={!!error}
      maxLength={maxLength}
    >
      <Label>{label}</Label>
      {multiline ? <TextArea rows={3} className={control()} /> : <Input className={control()} />}
      {description && <Text slot="description">{description}</Text>}
      {error && (
        <Text slot="errorMessage" className={message()} role="alert">
          {error}
        </Text>
      )}
    </AriaTextField>
  );
}

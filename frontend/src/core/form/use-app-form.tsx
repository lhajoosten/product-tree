import { createFormHook, createFormHookContexts } from "@tanstack/react-form";
import type { ComponentProps } from "react";
import { Button } from "../ui/Button";

export { useStore } from "@tanstack/react-form";

const { fieldContext, formContext, useFormContext } = createFormHookContexts();

function SubmitButton({
  children,
  disabled,
  className,
}: Pick<ComponentProps<typeof Button>, "children" | "disabled" | "className">) {
  const form = useFormContext();
  return (
    <form.Subscribe selector={(state) => state.isSubmitting}>
      {(pending) => (
        <Button type="submit" className={className} loading={pending} disabled={disabled}>
          {children}
        </Button>
      )}
    </form.Subscribe>
  );
}

export const { useAppForm } = createFormHook({
  fieldContext,
  formContext,
  fieldComponents: {},
  formComponents: { SubmitButton },
});

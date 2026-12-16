import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, expectTypeOf, test, vi } from "vitest";
import { z } from "zod";
import type { ComponentProps } from "react";
import { useAppForm } from "./use-app-form";
import { FormTextField, FormCheckbox } from "./fields";

const schema = z.object({
  name: z.string().trim().min(1, "Enter a name"),
  confirmed: z.boolean().refine(Boolean, "Confirm first"),
  items: z.array(z.string()),
});
type Values = z.input<typeof schema>;
function Example({ save, error }: { error?: string; save: (input: Values) => Promise<void> }) {
  const form = useAppForm({
    defaultValues: { name: "", confirmed: false, items: ["first"] },
    validators: { onSubmit: schema },
    onSubmit: async ({ value }) => {
      expectTypeOf(value).toEqualTypeOf<Values>();
      await save(schema.parse(value));
    },
  });
  return (
    <form.AppForm>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void form.handleSubmit();
        }}
      >
        <form.Field name="name">
          {(field) => <FormTextField field={field} label="Name" error={error} />}
        </form.Field>
        <form.Field name="confirmed">
          {(field) => {
            expectTypeOf(field).not.toMatchTypeOf<ComponentProps<typeof FormTextField>["field"]>();
            return <FormCheckbox field={field}>Confirm</FormCheckbox>;
          }}
        </form.Field>
        <form.Field name="items" mode="array">
          {(field) => (
            <button type="button" onClick={() => field.pushValue("next")}>
              Add ({field.state.value.length})
            </button>
          )}
        </form.Field>
        <form.Subscribe selector={(state) => [state.isDirty, state.isTouched] as const}>
          {([dirty, touched]) => (
            <output>
              {dirty ? "edited" : "clean"} {touched ? "touched" : "untouched"}
            </output>
          )}
        </form.Subscribe>
        <button type="button" onClick={() => form.reset()}>
          Reset
        </button>
        <form.SubmitButton>Save</form.SubmitButton>
      </form>
    </form.AppForm>
  );
}

test("binds Zod errors, touched state and array edits and resets the complete form", async () => {
  const user = userEvent.setup();
  const save = vi.fn<(value: Values) => Promise<void>>();
  render(<Example save={save} />);
  const name = screen.getByRole("textbox", { name: "Name" });
  await user.click(screen.getByText("Save"));
  expect(await screen.findByText("Enter a name")).toBeVisible();
  expect(screen.getByRole("checkbox")).toHaveAccessibleDescription("Confirm first");
  expect(save).not.toHaveBeenCalled();
  await user.type(name, "Plan");
  await user.click(screen.getByText("Add (1)"));
  expect(screen.getByText("Add (2)")).toBeVisible();
  expect(screen.getByText("edited touched")).toBeVisible();
  await user.click(screen.getByText("Reset"));
  expect(name).toHaveValue("");
  expect(screen.getByText("Add (1)")).toBeVisible();
  expect(screen.getByText("clean untouched")).toBeVisible();
});

test("keeps typed values and prevents repeat submissions while saving", async () => {
  const user = userEvent.setup();
  const controller = new AbortController();
  const pending = new Promise<void>((resolve) =>
    controller.signal.addEventListener("abort", () => resolve()),
  );
  const save = vi.fn<(value: Values) => Promise<void>>(() => pending);
  render(<Example save={save} />);
  await user.type(screen.getByRole("textbox"), "  Plan  ");
  await user.click(screen.getByRole("checkbox"));
  const button = screen.getByRole("button", { name: "Save" });
  await user.click(button);
  await waitFor(() => expect(button).toBeDisabled());
  await user.click(button);
  expect(save).toHaveBeenCalledExactlyOnceWith({ name: "Plan", confirmed: true, items: ["first"] });
  controller.abort();
  await waitFor(() => expect(button).toBeEnabled());
});

test("a server field error preserves input for correction", async () => {
  const user = userEvent.setup();
  const save = vi.fn<(value: Values) => Promise<void>>();
  const { rerender } = render(<Example save={save} />);
  const name = screen.getByRole("textbox");
  await user.type(name, "Existing");
  rerender(<Example save={save} error="Already in use" />);
  expect(name).toHaveValue("Existing");
  expect(name).toHaveAccessibleDescription("Already in use");
});

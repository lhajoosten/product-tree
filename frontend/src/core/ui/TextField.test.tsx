import { render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { TextField } from "./TextField";
import { IconButton } from "./IconButton";

test("associates a field label, help and validation error", () => {
  render(
    <TextField
      label="Name"
      value=""
      description="Public name"
      error="Name required"
      onChange={vi.fn<(value: string) => void>()}
    />,
  );
  const input = screen.getByRole("textbox", { name: "Name" });
  expect(input).toHaveAttribute("aria-invalid", "true");
  expect(input).toHaveAccessibleDescription(/Public name/);
  expect(input).toHaveAccessibleDescription(/Name required/);
});
test("an icon button supports keyboard activation without submitting a parent form", async () => {
  const user = userEvent.setup();
  const press = vi.fn<() => void>();
  render(
    <form>
      <IconButton label="Dismiss" onPress={press}>
        ×
      </IconButton>
    </form>,
  );
  const button = screen.getByRole("button", { name: "Dismiss" });
  expect(button).toHaveAttribute("type", "button");
  await user.tab();
  expect(button).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(press).toHaveBeenCalledTimes(1);
});

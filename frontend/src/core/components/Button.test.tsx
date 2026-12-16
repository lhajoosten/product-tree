import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, expectTypeOf, test, vi } from "vitest";
import type { ComponentProps } from "react";
import { Button } from "./Button";

test("supports keyboard activation and blocks disabled and pending clicks", async () => {
  expectTypeOf<ComponentProps<typeof Button>["loading"]>().toEqualTypeOf<boolean | undefined>();
  const user = userEvent.setup();
  const click = vi.fn<() => void>();
  const { rerender } = render(<Button onClick={click}>Save</Button>);
  const control = screen.getByRole("button", { name: "Save" });
  await user.tab();
  expect(control).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(click).toHaveBeenCalledTimes(1);
  rerender(
    <Button disabled onClick={click}>
      Save
    </Button>,
  );
  expect(control).toBeDisabled();
  await user.click(control);
  rerender(
    <Button loading onClick={click}>
      Save
    </Button>,
  );
  expect(control).toHaveAccessibleName("Save");
  expect(control).toHaveAttribute("aria-busy", "true");
  expect(control).toBeDisabled();
  await user.click(control);
  expect(click).toHaveBeenCalledTimes(1);
});

test("focusable pending actions retain keyboard focus without repeating the action", async () => {
  const user = userEvent.setup();
  const click = vi.fn<() => void>();
  const action = (loading: boolean) => (
    <Button aria-disabled={false} loading={loading} onClick={click}>
      Move
    </Button>
  );
  const { rerender } = render(action(false));
  const control = screen.getByRole("button", { name: "Move" });
  await user.tab();
  rerender(action(true));
  expect(control).toHaveFocus();
  expect(control).toHaveAttribute("aria-disabled", "true");
  await user.keyboard("{Enter}");
  expect(click).not.toHaveBeenCalled();
  rerender(action(false));
  expect(control).not.toHaveAttribute("aria-busy");
  await user.keyboard("{Enter}");
  expect(click).toHaveBeenCalledTimes(1);
});

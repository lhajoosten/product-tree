import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, expectTypeOf, test, vi } from "vitest";
import { Explorer, type ExplorerProps } from "./Explorer";

function example() {
  return {
    renderProductChoices: () => null,
    releases: [],
    root: {
      count: 2,
      id: "id-product",
      kind: "product",
      key: "root:42",
      name: "Meal Picker",
      children: [
        {
          count: 2,
          id: "id-epic",
          kind: "epic",
          key: "orders",
          name: "Ordering",
          children: [
            {
              id: "id-feature",
              kind: "feature",
              count: 2,
              key: "orders.checkout",
              name: "Checkout",
              children: [],
            },
          ],
        },
      ],
    },
    background: "blank",
    icon: "chef",
    subtitle: "Draft",
    grouping: "product",
    activeKey: "orders",
    expandedKeys: new Set(["root:42"]),
    onGroupChange: vi.fn<ExplorerProps["onGroupChange"]>(),
    onToggle: vi.fn<ExplorerProps["onToggle"]>(),
    onSelect: vi.fn<ExplorerProps["onSelect"]>(),
    onCollapse: vi.fn<ExplorerProps["onCollapse"]>(),
  } satisfies ExplorerProps;
}

test("grouping, expansion and collapse are controlled independently of selection", async () => {
  expectTypeOf<ExplorerProps["grouping"]>().toEqualTypeOf<"product" | "release">();
  expectTypeOf<ExplorerProps["expandedKeys"]>().toEqualTypeOf<ReadonlySet<string>>();
  const props = example();
  const user = userEvent.setup();
  const { rerender } = render(<Explorer {...props} />);
  const picker = screen.getByLabelText("Group tree");
  expect(picker).toHaveValue("product");
  await user.selectOptions(picker, "release");
  expect(props.onGroupChange).toHaveBeenCalledWith("release");
  await user.click(screen.getByRole("button", { name: "Expand Ordering" }));
  expect(props.onToggle).toHaveBeenCalledWith("orders");
  expect(screen.queryByText("Checkout")).toBeNull();
  rerender(<Explorer {...props} expandedKeys={new Set(["root:42", "orders"])} />);
  expect(screen.getByText("Checkout")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Collapse tree" }));
  expect(props.onCollapse).toHaveBeenCalledOnce();
  expect(props.onSelect).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Ordering" })).toHaveAttribute("aria-current", "true");
});

test("unavailable selection stays unmarked and keyboard selection emits the opaque key", async () => {
  const props = example();
  const user = userEvent.setup();
  render(<Explorer {...props} activeKey={null} />);
  expect(screen.getByRole("navigation").querySelector("[aria-current]")).toBeNull();
  screen.getByRole("button", { name: "Ordering" }).focus();
  await user.keyboard("{Enter}");
  expect(props.onSelect).toHaveBeenCalledWith("orders");
  expect(props.onToggle).not.toHaveBeenCalled();
});

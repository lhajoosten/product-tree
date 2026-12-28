import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import { initialFilters, type Filters } from "../lib/backlog-views";
import { BacklogViewChoices } from "./BacklogViews";

const counts = {
  Open: 4,
  All: 6,
  "No sprint": 1,
  "No release": 2,
  "No estimate": 1,
  "Needs review": 2,
  Blocked: 1,
};

test("quick views keep the search and progress setting and report matching counts", async () => {
  const user = userEvent.setup();
  const update = vi.fn<(next: Filters) => void>();
  const filters = { ...initialFilters, text: "Payments", progress: true };
  render(<BacklogViewChoices counts={counts} filters={filters} update={update} />);
  await user.tab();
  expect(
    screen.getByRole("button", { name: "Needs review", description: "2 work items" }),
  ).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(update).toHaveBeenLastCalledWith({ ...filters, view: "Needs review" });
  await user.click(screen.getByRole("button", { name: "Blocked", description: "1 work item" }));
  expect(update).toHaveBeenLastCalledWith({ ...filters, view: "Blocked" });
});

test("save, clear, reapply and remove a named combination without changing the current selection on removal", async () => {
  const user = userEvent.setup();
  const update = vi.fn<(next: Filters) => void>();
  const choices = (filters: Filters) => (
    <BacklogViewChoices counts={counts} filters={filters} update={update} />
  );
  const selection = { text: "Card", view: "Needs review", progress: true } as const;
  const { rerender } = render(choices({ ...initialFilters, ...selection }));
  const input = screen.getByRole("textbox", { name: "View name" });
  await user.type(input, "  ");
  expect(screen.getByRole("button", { name: "Save view" })).toBeDisabled();
  await user.type(input, "Payments  {Enter}");
  const saved = [{ name: "Payments", selection }];
  expect(update).toHaveBeenLastCalledWith({ ...selection, saved });
  rerender(choices({ ...initialFilters, saved }));
  await user.clear(input);
  await user.type(input, "PAYMENTS{Enter}");
  expect(screen.getByRole("alert")).toHaveTextContent("Choose a different name.");
  expect(update).toHaveBeenCalledTimes(1);
  await user.click(screen.getByRole("button", { name: /^Payments/ }));
  expect(update).toHaveBeenLastCalledWith({ ...selection, saved });
  rerender(choices({ ...selection, saved }));
  expect(screen.getByRole("button", { name: /^Payments/ })).toHaveAttribute("aria-pressed", "true");
  await user.click(screen.getByRole("button", { name: "Remove saved view Payments" }));
  expect(update).toHaveBeenLastCalledWith({ ...selection, saved: [] });
});

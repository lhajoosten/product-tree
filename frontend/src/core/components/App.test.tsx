import { RouterProvider, createMemoryHistory } from "@tanstack/react-router";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { createAppRouter } from "@/core/router";

vi.mock("../../api/identity", () => ({ getSession: async () => null }));

beforeEach(() => {
  // The router scrolls after navigation. jsdom has no layout or scroll implementation.
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

function renderAt(pathname: string) {
  const history = createMemoryHistory({ initialEntries: [pathname] });
  const router = createAppRouter(history);
  render(<RouterProvider router={router} />);
  return history;
}

test("renders Home with product branding and current navigation", async () => {
  renderAt("/");

  const navigation = await screen.findByRole("navigation", { name: "Main" });
  expect(screen.getByText("Product Tree")).toBeInTheDocument();
  expect(within(navigation).getByRole("link", { name: "Home", current: "page" })).toBeVisible();
  expect(
    within(screen.getByRole("main")).getByRole("heading", { name: "Sign in to Product Tree" }),
  ).toBeVisible();
});

test("returns home by keyboard and restores the route and heading focus through history", async () => {
  const user = userEvent.setup();
  const history = renderAt("/missing");
  await screen.findByRole("heading", { name: "Page not found" });

  await user.tab();
  await user.tab();
  expect(screen.getByRole("link", { name: "Return home" })).toHaveFocus();
  await user.keyboard("{Enter}");

  expect(await screen.findByRole("heading", { name: "Sign in to Product Tree" })).toHaveFocus();
  expect(history.location.pathname).toBe("/");
  expect(document.title).toBe("Sign in to Product Tree");

  act(() => history.back());
  expect(await screen.findByRole("heading", { name: "Page not found" })).toHaveFocus();
  expect(history.location.pathname).toBe("/missing");
  expect(document.title).toBe("Page not found · Product Tree");

  act(() => history.forward());
  expect(await screen.findByRole("heading", { name: "Sign in to Product Tree" })).toHaveFocus();
  expect(history.location.pathname).toBe("/");
  expect(document.title).toBe("Sign in to Product Tree");
});

import { RouterProvider, createMemoryHistory } from "@tanstack/react-router";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { LoadingPanel } from "./LoadingPage";
import { createAppRouter } from "@/core/router";

vi.mock("../../api/setup", () => ({ firstRun: async () => null }));
vi.mock("../../api/identity", () => ({ getSession: async () => null }));

beforeEach(() => {
  // A slow lazy route can mount the loading skeleton before the page.
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn<() => void>(),
    removeEventListener: vi.fn<() => void>(),
  }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  // The router scrolls after navigation. jsdom has no layout or scroll implementation.
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function renderAt(pathname: string) {
  const history = createMemoryHistory({ initialEntries: [pathname] });
  const router = createAppRouter(history);
  render(<RouterProvider router={router} />);
  return history;
}

test("announces panel loading immediately without flashing a skeleton for quick reads", () => {
  vi.stubGlobal("matchMedia", () => new EventTarget());
  vi.useFakeTimers();
  try {
    const { container } = render(<LoadingPanel name="draft" message="Loading draft…" />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading draft…");
    act(() => {
      vi.advanceTimersByTime(149);
    });
    expect(container.querySelector("[data-boneyard]")).toBeNull();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(container.querySelector('[data-boneyard="draft"]')).toBeInTheDocument();
  } finally {
    vi.useRealTimers();
  }
});

test("shows only branding in the sign-in header", async () => {
  renderAt("/");

  const header = within(await screen.findByRole("banner"));
  expect(header.getByText("Product Tree")).toBeVisible();
  expect(header.queryByRole("link", { name: "Home" })).toBeNull();
  expect(header.queryByRole("combobox", { name: "Appearance" })).toBeNull();
  expect(
    await within(screen.getByRole("main")).findByRole("heading", {
      name: "Sign in to Product Tree",
    }),
  ).toBeVisible();
});

test("returns home by keyboard and restores the route and heading focus through history", async () => {
  const user = userEvent.setup();
  const history = renderAt("/missing");
  await screen.findByRole("heading", { name: "Page not found" });

  await user.tab();
  expect(screen.getByRole("combobox", { name: "Appearance" })).toHaveFocus();
  await user.tab();
  expect(screen.getByRole("link", { name: "Home" })).toHaveFocus();
  await user.tab();
  expect(screen.getByRole("link", { name: "Return home" })).toHaveFocus();
  await user.keyboard("{Enter}");

  expect(await screen.findByRole("heading", { name: "Sign in to Product Tree" })).toHaveFocus();
  expect(history.location.pathname).toBe("/");
  expect(document.title).toBe("Sign in");

  act(() => history.back());
  expect(await screen.findByRole("heading", { name: "Page not found" })).toHaveFocus();
  expect(history.location.pathname).toBe("/missing");
  expect(document.title).toBe("Page not found");

  act(() => history.forward());
  expect(await screen.findByRole("heading", { name: "Sign in to Product Tree" })).toHaveFocus();
  expect(history.location.pathname).toBe("/");
  expect(document.title).toBe("Sign in");
});

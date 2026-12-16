import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { expect, test } from "vitest";

import { PageState } from "./PageState";

function RequestFixture() {
  const [kind, setKind] = useState<"loading" | "empty" | "error">("error");
  const messages = {
    error: "The request failed.",
    loading: "Loading results…",
    empty: "No results are available.",
  };

  return (
    <>
      <PageState
        heading="Results"
        message={messages[kind]}
        {...(kind === "error" ? { kind, onRetry: () => setKind("loading") } : { kind })}
      />
      {kind === "loading" && (
        <button type="button" onClick={() => setKind("empty")}>
          Resolve request
        </button>
      )}
    </>
  );
}

test("offers a keyboard retry and exposes loading and empty feedback", async () => {
  const user = userEvent.setup();
  const url = window.location.href;
  render(<RequestFixture />);

  expect(screen.getByText("The request failed.")).toBeVisible();
  await user.tab();
  expect(screen.getByRole("button", { name: "Try again" })).toHaveFocus();
  await user.keyboard("{Enter}");

  expect(screen.getByRole("status")).toHaveTextContent("Loading results…");
  expect(window.location.href).toBe(url);

  await user.click(screen.getByRole("button", { name: "Resolve request" }));
  expect(screen.getByRole("heading", { name: "Results" })).toBeVisible();
  expect(screen.getByText("No results are available.")).toBeVisible();
});

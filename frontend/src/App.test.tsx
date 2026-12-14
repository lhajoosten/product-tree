import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";

import App from "./App";

test("renders the product tree heading", () => {
  render(<App />);

  expect(screen.getByRole("heading", { name: "Product Tree" })).toBeInTheDocument();
});

test("links to the backend health endpoint", () => {
  render(<App />);

  expect(screen.getByRole("link", { name: "Check API health" })).toHaveAttribute("href", "/api/");
});

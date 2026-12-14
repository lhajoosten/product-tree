import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";

import App from "./App";
import { healthApiGet } from "./api/generated/sdk.gen";

vi.mock("./api/generated/sdk.gen", () => ({
  healthApiGet: vi.fn<typeof healthApiGet>(),
}));

const healthyResponse = {
  data: { code: 200, status: "ok" },
  request: new Request("http://localhost/api/"),
  response: new Response(),
};

test("renders the product tree heading", () => {
  render(<App />);

  expect(screen.getByRole("heading", { name: "Product Tree" })).toBeInTheDocument();
});

test("displays the backend health status", async () => {
  vi.mocked(healthApiGet).mockResolvedValueOnce(healthyResponse);
  render(<App />);

  await userEvent.click(screen.getByRole("button", { name: "Check API health" }));

  await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("API is healthy."));
});

test("allows a failed health check to be retried", async () => {
  vi.mocked(healthApiGet)
    .mockRejectedValueOnce(new Error("Service unavailable"))
    .mockResolvedValueOnce(healthyResponse);
  render(<App />);
  const button = screen.getByRole("button", { name: "Check API health" });
  const user = userEvent.setup();

  await user.click(button);

  await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("API is unavailable."));
  expect(button).toBeEnabled();

  await user.click(button);

  await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("API is healthy."));
});

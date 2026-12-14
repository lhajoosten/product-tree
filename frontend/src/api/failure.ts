import type { ApiFailure } from "./generated/types.gen";
import { zApiFailure } from "./generated/zod.gen";

export type RequestFailure =
  | { kind: "rejected"; problem: ApiFailure }
  | { kind: "timeout" | "network" | "malformed" };

export function classifyFailure(error: unknown, response?: Response): RequestFailure {
  if (error instanceof DOMException && error.name === "TimeoutError") {
    return { kind: "timeout" };
  }
  if (!response) return { kind: "network" };
  const problem = zApiFailure.safeParse(error);
  if (!response.ok && problem.success) {
    return { kind: "rejected", problem: problem.data };
  }
  return { kind: "malformed" };
}

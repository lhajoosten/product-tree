import { z } from "zod";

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

const requestIdSchema = z.uuid();

export class ApiRequestError extends Error {
  readonly failure: RequestFailure;
  readonly status: number | undefined;
  readonly requestId: string | undefined;

  constructor(error: unknown, response?: Response) {
    super("The API request could not be completed.");
    this.status = response?.status;
    this.failure = classifyFailure(error, response);
    const header = requestIdSchema.safeParse(response?.headers.get("X-Request-ID"));
    this.requestId =
      this.failure.kind === "rejected" ? this.failure.problem.request_id : header.data;
  }

  get code() {
    return this.failure.kind === "rejected" ? this.failure.problem.code : undefined;
  }
}

export function requireSuccess(result: { error?: unknown; response?: Response }) {
  if (result.response?.ok !== true || result.error !== undefined) {
    throw new ApiRequestError(result.error, result.response);
  }
}

import { expect, expectTypeOf, test } from "vitest";

import { ApiRequestError, classifyFailure, requireSuccess } from "./failure";
import { getWorkspaceApiWorkspacesWorkspaceIdGet, healthApiGet } from "./generated/sdk.gen";
import type { ApiFailure, DatabaseProblem, UnexpectedProblem } from "./generated/types.gen";

const request_id = "01912345-1234-7123-8123-123456789abc";

async function failure(fetch: typeof globalThis.fetch) {
  const { error, response } = await healthApiGet({ baseUrl: "https://example.test", fetch });
  return classifyFailure(error, response);
}

test.each([
  [401, { code: "authentication_required", detail: "Sign in", request_id }],
  [403, { code: "fresh_authentication_required", detail: "Verify again", request_id }],
  [403, { code: "permission_denied", detail: "Denied", request_id }],
  [403, { code: "request_origin_rejected", detail: "Invalid origin", request_id }],
  [429, { code: "authentication_rate_limited", detail: "Too many attempts", request_id }],
  [409, { code: "data_integrity", detail: "Conflict", request_id }],
  [
    422,
    {
      code: "validation_error",
      detail: [{ loc: ["query", "version"], type: "int_parsing", msg: "Invalid value" }],
      request_id,
    },
  ],
  [500, { code: "database_error", detail: "Failed", request_id }],
  [500, { code: "unexpected", detail: "Failed", request_id }],
] as const)("validates a %i failure from the generated fetch client", async (status, problem) => {
  const result = await failure(async () => Response.json(problem, { status }));
  expect(result).toEqual({ kind: "rejected", problem });
});

test("generated codes narrow two different server failures", () => {
  expectTypeOf<Extract<ApiFailure, { code: "database_error" }>>().toExtend<DatabaseProblem>();
  expectTypeOf<Extract<ApiFailure, { code: "unexpected" }>>().toExtend<UnexpectedProblem>();
  expectTypeOf<DatabaseProblem>().not.toExtend<UnexpectedProblem>();
});

test.each([
  "invalid JSON",
  JSON.stringify({ code: "database_error", detail: "missing ID" }),
  JSON.stringify({ code: "unknown", request_id, detail: "unknown" }),
])("rejects malformed failure %s", async (body) => {
  expect(await failure(async () => new Response(body, { status: 500 }))).toEqual({
    kind: "malformed",
  });
});

test("distinguishes malformed success, transport failure and timeout", async () => {
  expect(
    await failure(
      async () => new Response("{", { headers: { "Content-Type": "application/json" } }),
    ),
  ).toEqual({ kind: "malformed" });
  expect(
    await failure(async () => {
      throw new TypeError("offline");
    }),
  ).toEqual({ kind: "network" });
  expect(
    await failure(async () => {
      throw new DOMException("deadline", "TimeoutError");
    }),
  ).toEqual({ kind: "timeout" });
});

test.each(["fresh_authentication_required", "permission_denied"] as const)(
  "preserves %s and request correlation across the generated client",
  async (code) => {
    const result = await getWorkspaceApiWorkspacesWorkspaceIdGet({
      baseUrl: "https://example.test",
      path: { workspace_id: request_id },
      fetch: async () => Response.json({ code, detail: "Denied", request_id }, { status: 403 }),
    });
    expect(() => requireSuccess(result)).toThrow(
      expect.objectContaining({ code, requestId: request_id }),
    );
  },
);

test("rejects unvalidated identity codes and only uses a valid correlation header", () => {
  const response = new Response(null, {
    status: 401,
    headers: { "X-Request-ID": request_id },
  });
  const error = new ApiRequestError({ code: "authentication_required" }, response);
  expect(error.code).toBeUndefined();
  expect(error.failure).toEqual({ kind: "malformed" });
  expect(error.requestId).toBe(request_id);
});

test("surfaces a malformed successful response instead of reporting a successful write", () => {
  const response = new Response("{", { status: 201 });
  expect(() => requireSuccess({ error: new SyntaxError("Malformed JSON"), response })).toThrow(
    expect.objectContaining({ failure: { kind: "malformed" } }),
  );
});

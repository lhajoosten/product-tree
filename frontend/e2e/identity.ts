import { zApiFailure } from "../src/api/generated/zod.gen.ts";
import { generateKeyPairSync, randomBytes } from "node:crypto";

import { expect } from "@playwright/test";
import type { Page, Route } from "@playwright/test";

import type {
  ApiFailure,
  Role,
  SessionSummary,
  WorkspaceSummary,
} from "../src/api/generated/types.gen";

export const workspaceId = "01912345-1234-7123-8123-123456789abc";
const firstAccount = "01912345-1234-7123-8123-123456789abd";
export const secondAccount = "01912345-1234-7123-8123-123456789abe";
export const requestId = "01912345-1234-7123-8123-123456789abf";
const workspacePath = `/api/workspaces/${workspaceId}`;

async function enablePasskey(page: Page, existing: boolean) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  if (!existing) return;
  const { privateKey } = generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
    privateKeyEncoding: { type: "pkcs8", format: "der" },
    publicKeyEncoding: { type: "spki", format: "der" },
  });
  await cdp.send("WebAuthn.addCredential", {
    authenticatorId,
    credential: {
      credentialId: randomBytes(32).toString("base64"),
      privateKey: privateKey.toString("base64"),
      isResidentCredential: true,
      rpId: "localhost",
      userHandle: randomBytes(16).toString("base64"),
      signCount: 0,
    },
  });
}

export function problem(
  route: Route,
  status: number,
  code: Exclude<ApiFailure["code"], "validation_error">,
) {
  const json = zApiFailure.parse({ code, detail: "Fixture refusal", request_id: requestId });
  return route.fulfill({ status, json });
}

export async function fixture(page: Page, existing = true) {
  const state: {
    account: string;
    displayName: string;
    role: Role;
    name: string;
    member: boolean;
    joined: WorkspaceSummary[];
    freshlyVerified: boolean;
    renames: string[];
    invitationAttempts: number;
  } = {
    account: firstAccount,
    displayName: "Workspace owner",
    role: "owner",
    name: "Design workspace",
    member: true,
    joined: [],
    freshlyVerified: true,
    renames: [],
    invitationAttempts: 0,
  };

  function workspace(): WorkspaceSummary {
    return { id: workspaceId, name: state.name, role: state.role };
  }

  await enablePasskey(page, existing);
  await page.route("**/api/auth/setup/installation", (route) =>
    route.fulfill({ json: { mode: "initialized" } }),
  );
  await page.route("**/api/auth/setup/status", (route) =>
    route.fulfill({ contentType: "application/json", body: "null" }),
  );
  await page.route("**/api/auth/setup/start", (route) =>
    route.fulfill({ json: { phase: "legacy", workspace: "Personal workspace", role: "owner" } }),
  );
  await page.route("**/api/auth/password", (route) => route.fulfill({ json: false }));

  await page.route(/\/api\/auth\/(sign-in|reauthentication)\/options$/, (route) =>
    route.fulfill({
      json: {
        ceremony_id: requestId,
        public_key_json: JSON.stringify({
          challenge: randomBytes(32).toString("base64url"),
          rpId: "localhost",
          userVerification: "required",
        }),
      },
    }),
  );

  await page.route(/\/api\/auth\/(sign-in|reauthentication)\/verify$/, async (route) => {
    const body: unknown = route.request().postDataJSON();
    expect(body).toEqual({ ceremony_id: requestId, credential_json: expect.any(String) });
    state.freshlyVerified = true;
    await route.fulfill({
      status: 204,
      headers: { "Set-Cookie": "pt_session=browser; HttpOnly; Path=/; SameSite=Lax" },
    });
  });

  async function signedIn(route: Route) {
    const headers = await route.request().allHeaders();
    return new Headers(headers).get("cookie")?.includes("pt_session=browser") ?? false;
  }

  await page.route("**/api/accounts/me/password", (route) =>
    route.fulfill({
      json: { account_id: state.account, available: false, email: null, version: null },
    }),
  );
  await page.route("**/api/accounts/me/recovery-codes", (route) =>
    route.fulfill({ json: { account_id: state.account, generation: null, remaining: 0 } }),
  );
  await page.route("**/api/accounts/me/sessions", (route) =>
    route.fulfill({
      json: {
        account_id: state.account,
        sessions: [
          {
            id: state.account === secondAccount ? secondAccount : requestId,
            device: "Chrome on Linux",
            current: true,
            created_at: "2026-01-21T11:00:00Z",
            last_seen_at: "2026-01-21T12:00:00Z",
          },
        ],
      },
    }),
  );
  await page.route("**/api/accounts/me/passkeys", (route) =>
    route.fulfill({
      json: {
        account_id: state.account,
        passkeys: [
          {
            id: requestId,
            label: "Passkey",
            created_at: null,
            last_used_at: "2026-01-21T12:00:00Z",
          },
        ],
      },
    }),
  );
  await page.route("**/api/accounts/me/email", (route) =>
    route.fulfill({ json: { account_id: state.account, verified: null, pending: null } }),
  );
  await page.route("**/api/auth/session", async (route) => {
    if (!(await signedIn(route))) return problem(route, 401, "authentication_required");
    const data: SessionSummary = {
      account: {
        id: state.account,
        name: state.account === secondAccount ? "Second account" : state.displayName,
      },
      workspaces: state.member ? [...state.joined, workspace()] : [],
      freshly_verified: state.freshlyVerified,
    };
    return route.fulfill({ json: data });
  });

  await page.route(`**${workspacePath}`, async (route) => {
    const writing = route.request().method() === "PATCH";
    if (writing) {
      const body: unknown = route.request().postDataJSON();
      if (
        typeof body !== "object" ||
        body === null ||
        !("name" in body) ||
        typeof body.name !== "string"
      ) {
        throw new Error("Expected a workspace name from the generated client.");
      }
      state.renames.push(body.name);
    }
    if (!(await signedIn(route))) return problem(route, 401, "authentication_required");
    if (!state.member) return problem(route, 404, "workspace_resource_not_found");
    if (writing) {
      if (state.role === "viewer") return problem(route, 403, "permission_denied");
      state.name = state.renames.at(-1) ?? state.name;
    }
    return route.fulfill({ json: workspace() });
  });

  await page.route(`**${workspacePath}/products`, (route) => route.fulfill({ json: [] }));

  await page.route(`**${workspacePath}/members`, async (route) => {
    if (state.role !== "owner") return problem(route, 403, "permission_denied");
    return route.fulfill({ json: [] });
  });

  await page.route("**/api/workspaces/*/email-invitations", (route) =>
    route.fulfill({ json: { enabled: false, pending: [] } }),
  );
  await page.route(`**${workspacePath}/invitations`, async (route) => {
    state.invitationAttempts += 1;
    if (!(await signedIn(route))) return problem(route, 401, "authentication_required");
    if (state.role !== "owner") return problem(route, 403, "permission_denied");
    if (!state.freshlyVerified) return problem(route, 403, "fresh_authentication_required");
    return route.fulfill({ status: 201, json: { token: randomBytes(32).toString("base64url") } });
  });

  return state;
}

export async function registration(
  page: Page,
  expected: { token: string; name?: string; purpose: "recovery" | "enrollment" },
) {
  const state = await fixture(page, false);
  let prompts = 0;
  await page.route("**/api/auth/sign-in/options", (route) => {
    prompts++;
    return route.fallback();
  });
  await page.route(/\/api\/auth\/(registration|setup\/passkey)\/options$/, (route) => {
    expect(route.request().postDataJSON()).toEqual(
      route.request().url().includes("/setup/") ? { id: requestId } : expected,
    );
    return route.fulfill({
      json: {
        ceremony_id: requestId,
        public_key_json: JSON.stringify({
          challenge: randomBytes(32).toString("base64url"),
          rp: { id: "localhost", name: "Product Tree" },
          user: {
            id: randomBytes(16).toString("base64url"),
            name: "Maya",
            displayName: "Maya Chen",
          },
          pubKeyCredParams: [{ type: "public-key", alg: -7 }],
          authenticatorSelection: { residentKey: "required", userVerification: "required" },
        }),
      },
    });
  });
  await page.route(
    expected.purpose === "recovery"
      ? "**/api/auth/recovery/verify"
      : "**/api/auth/registration/verify",
    (route) => {
      expect(route.request().postDataJSON()).toEqual({
        ceremony_id: requestId,
        credential_json: expect.any(String),
      });
      if (expected.purpose === "recovery")
        return route.fulfill({ json: { generation: requestId, codes: ["REPLACEMENT-CODE"] } });
      return route.fulfill({ status: 204 });
    },
  );
  return { state, prompts: () => prompts };
}

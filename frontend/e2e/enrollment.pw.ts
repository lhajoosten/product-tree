import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { fixture, registration, problem, requestId, secondAccount, workspaceId } from "./identity";

const code = "Ab_-" + "x".repeat(39);
const accepted = "Invitation accepted. Choose a workspace to open.";

async function pasteCode(page: Page) {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate((value) => navigator.clipboard.writeText(value), code);
  await page.keyboard.press("Control+v");
}

async function joining(page: Page, failRefresh = false) {
  const state = await fixture(page);
  let submissions = 0;
  let registrations = 0;
  await page.route("**/api/auth/registration/**", (route) => {
    registrations++;
    return route.abort();
  });
  await page.route("**/api/workspaces/accept-invitation", async (route) => {
    submissions++;
    expect(route.request().postDataJSON()).toEqual({ token: code });
    expect((await route.request().allHeaders()).cookie).toContain("pt_session=browser");
    state.joined.push({ id: requestId, name: "Cedar Collective", role: "viewer" });
    if (failRefresh)
      await page.route("**/api/auth/session", (r) => problem(r, 500, "database_error"), {
        times: 1,
      });
    await route.fulfill({ status: 204 });
  });
  return () => {
    expect(submissions).toBe(1);
    expect(registrations).toBe(0);
  };
}

test("existing account confirms membership and can back out before joining", async ({ page }) => {
  const verify = await joining(page);
  await page.goto("/enroll");
  await page.getByRole("link", { name: "Sign in to join" }).click();
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  await expect(page.getByText("Signed in as Workspace owner")).toBeVisible();
  await page.getByLabel("Invitation code", { exact: true }).fill(code);
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByText("Cedar Collective")).toHaveCount(0);
  await page.getByRole("link", { name: "Join with a code" }).click();
  await expect(page.getByLabel("Invitation code", { exact: true })).toHaveValue("");
  await page.getByLabel("Invitation code", { exact: true }).fill(code);
  await page.getByRole("button", { name: "Accept invitation" }).click();
  await expect(page.getByText(accepted)).toBeVisible();
  await page.reload();
  await expect(page.getByRole("listitem").filter({ hasText: "Cedar Collective" })).toContainText(
    "viewer",
  );
  await expect(page.getByRole("listitem").filter({ hasText: "Design workspace" })).toContainText(
    "owner",
  );
  verify();
});

test("retries only the membership read after acceptance", async ({ page }) => {
  const verify = await joining(page, true);
  await page.goto("/");
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  await page.getByRole("link", { name: "Join with a code" }).click();
  await page.getByLabel("Invitation code", { exact: true }).fill(code);
  await page.getByRole("button", { name: "Accept invitation" }).click();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(page.getByLabel("Invitation code", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("link", { name: "Cedar Collective" })).toBeVisible();
  verify();
});

for (const [width, name, role] of [
  [1000, "Personal workspace", "owner"],
  [390, "Cedar Collective", "editor"],
] as const) {
  test(`creates a passkey and waits for explicit sign-in as ${role}`, async ({ page }) => {
    const { state, prompts } = await registration(page, {
      token: code,
      name: "Maya Chen",
      purpose: "enrollment",
    });
    state.name = name;
    state.role = role;
    await page.setViewportSize({ width, height: 764 });
    await page.goto("/enroll");
    const tree = page.getByAltText(/Product → Release/);
    if (width === 1000) {
      await expect(tree).toBeVisible();
      await tree.evaluate((image) => {
        if (!(image instanceof HTMLImageElement)) throw new Error("Missing product tree image");
        return image.decode();
      });
    } else await expect(tree).toBeHidden();
    const input = page.getByLabel("Invitation or setup code", { exact: true });
    await page.getByRole("link", { name: "Sign in to join" }).focus();
    await page.keyboard.press("Tab");
    await expect(input).toBeFocused();
    await pasteCode(page);
    await expect(input).toHaveAttribute("type", "password");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await expect(input).toHaveAttribute("type", "text");
    await expect(input).toHaveValue(code);
    await page.keyboard.press("Tab");
    await expect(page.getByLabel("Display name")).toBeFocused();
    await page.keyboard.type("Maya Chen");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "Passkey saved" })).toBeFocused();
    expect(prompts()).toBe(0);
    expect(page.url()).not.toContain(code);
    expect(
      await page.evaluate(() => JSON.stringify([localStorage, sessionStorage, history.state])),
    ).not.toContain(code);
    await page.getByRole("button", { name: "Sign in with a passkey" }).click();
    await expect(page.getByRole("listitem").filter({ hasText: name })).toContainText(role);
    expect(prompts()).toBe(1);
  });
}

test("distinguishes incomplete and rejected codes, throttling, network failure and cancellation", async ({
  page,
}) => {
  await registration(page, { token: code, name: "Maya Chen", purpose: "enrollment" });
  await page.addInitScript(() => {
    navigator.credentials.create = async () => {
      throw new DOMException("Canceled", "NotAllowedError");
    };
  });
  await page.goto("/enroll");
  const input = page.getByLabel("Invitation or setup code", { exact: true });
  const submit = page.getByRole("button", { name: "Continue" });
  await input.fill("Ab");
  await page.getByLabel("Display name").fill("Maya Chen");
  await submit.click();
  await expect(input).toHaveAccessibleDescription(/43/);
  await input.fill(code);
  await page.route(
    "**/api/auth/registration/options",
    (route) => problem(route, 400, "authentication_failed"),
    { times: 1 },
  );
  await submit.click();
  await expect(input).toHaveAccessibleDescription(
    "We couldn’t use this code. Paste the full code or ask the sender for a new one.",
  );
  await expect(page.getByLabel("Display name")).toHaveValue("Maya Chen");
  await page.route(
    "**/api/auth/registration/options",
    (route) => problem(route, 429, "authentication_rate_limited"),
    { times: 1 },
  );
  await submit.click();
  await expect(page.getByRole("alert")).toContainText("Too many attempts");
  await page.route("**/api/auth/registration/options", (route) => route.abort(), { times: 1 });
  await submit.click();
  await expect(page.getByRole("alert")).toContainText("could not be reached");
  await submit.click();
  await expect(page.getByRole("alert")).toContainText("canceled or timed out");
});

test("requires confirmation again when another tab switches accounts", async ({ page }) => {
  const state = await fixture(page);
  let attempts = 0;
  await page.route("**/api/workspaces/accept-invitation", (route) => {
    attempts++;
    return route.fulfill({ status: 204 });
  });
  await page.goto("/enroll");
  await page.getByRole("link", { name: "Sign in to join" }).click();
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  const input = page.getByLabel("Invitation code", { exact: true });
  await input.fill(code);
  state.account = secondAccount;
  await page.getByRole("button", { name: "Accept invitation" }).click();
  await expect(page.getByText("Signed in as Second account")).toBeVisible();
  await expect(input).toHaveValue("");
  expect(attempts).toBe(0);
});

const destination = {
  workspace: "Cedar Collective",
  role: "editor",
  id: requestId,
  password_enabled: true,
};
const email = "maya@example.org";

for (const method of ["passkey", "password"]) {
  test(
    "resumes verified enrollment and saves codes before sign-in with " + method,
    async ({ page }) => {
      const { prompts } = await registration(page, {
        token: code,
        name: "Maya",
        purpose: "enrollment",
      });
      let phase = "email";
      await page.route("**/api/auth/setup/start", (route) => {
        expect(route.request().postDataJSON()).toEqual({ token: code, name: "Maya" });
        return route.fulfill({ json: { ...destination, phase } });
      });
      await page.route("**/api/auth/setup/status", (route) =>
        phase === "email"
          ? route.fallback()
          : route.fulfill({ json: { ...destination, phase, email } }),
      );
      await page.route("**/api/auth/setup/email", (route) => {
        expect(route.request().postDataJSON()).toEqual({ id: requestId, email });
        phase = "code";
        return route.fulfill({ status: 204 });
      });
      await page.route("**/api/auth/setup/confirm", (route) => {
        expect(route.request().postDataJSON()).toEqual({ id: requestId, code: "01234567" });
        phase = "method";
        return route.fulfill({ status: 204 });
      });
      await page.goto("/enroll");
      await page.getByLabel("Invitation or setup code", { exact: true }).fill(code);
      await page.getByLabel("Display name").fill("Maya");
      await page.getByRole("button", { name: "Continue" }).click();
      await expect(page.getByText("Cedar Collective")).toBeVisible();
      await page.getByLabel("Email address").fill(email);
      await page.getByRole("button", { name: "Send verification code" }).click();
      await expect(page.getByLabel("Verification code", { exact: true })).toBeVisible();
      await page.reload();
      await page.getByLabel("Verification code", { exact: true }).fill("01234567");
      await page.getByRole("button", { name: "Verify email" }).click();
      await expect(page.getByRole("heading", { name: "Secure your account" })).toBeVisible();
      await page.reload();
      const receipt = { generation: requestId, codes: ["SAVE-THIS-ONCE"] };
      if (method === "passkey") {
        await page.route("**/api/auth/setup/passkey/verify", (route) => {
          expect(route.request().postDataJSON()).toEqual({
            id: requestId,
            ceremony_id: requestId,
            credential_json: expect.any(String),
          });
          return route.fulfill({ json: receipt });
        });
        await page.getByRole("button", { name: "Create passkey" }).click();
      } else {
        await page.route("**/api/auth/password", (route) => route.fulfill({ json: true }));
        await page.route("**/api/auth/setup/authenticator", (route) =>
          route.fulfill({ json: { setup_id: requestId, secret: "A".repeat(32) } }),
        );
        const password = "a very long phrase for testing";
        await page.route("**/api/auth/setup/password", (route) => {
          expect(route.request().postDataJSON()).toEqual({
            id: requestId,
            setup_id: requestId,
            code: "123456",
            password,
          });
          return route.fulfill({ json: receipt });
        });
        await page.getByRole("button", { name: "Use a password and authenticator" }).click();
        await page.getByLabel(/New password/).fill(password);
        await page.getByLabel("Authenticator code").fill("123456");
        await page.getByRole("button", { name: "Confirm and create account" }).click();
      }
      await expect(page.getByText("SAVE-THIS-ONCE")).toBeVisible();
      await expect(page.getByRole("button", { name: "Finish" })).toBeDisabled();
      await page.getByRole("checkbox").click();
      await page.getByRole("button", { name: "Finish" }).click();
      await expect(page.getByText("SAVE-THIS-ONCE")).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Sign in with a passkey" })).toBeVisible();
      if (method === "password")
        await expect(page.getByRole("button", { name: "Use email and password" })).toBeVisible();
      expect(prompts()).toBe(0);
    },
  );
}

test("sign-in for an existing address waits for explicit acceptance", async ({ page }) => {
  await fixture(page);
  let acceptances = 0;
  await page.route("**/api/auth/setup/status", (route) =>
    route.fulfill({ json: { ...destination, phase: "existing", email } }),
  );
  await page.route("**/api/auth/setup/accept", (route) => {
    acceptances++;
    expect(route.request().postDataJSON()).toEqual({ id: requestId });
    return route.fulfill({ status: 204 });
  });
  await page.goto("/enroll");
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  const accept = page.getByRole("button", { name: "Accept invitation" });
  await expect(accept).toBeVisible();
  expect(acceptances).toBe(0);
  await accept.click();
  await expect(page).toHaveURL("/");
  expect(acceptances).toBe(1);
});

test("email links require explicit review and a name without repeating email proof", async ({
  page,
}) => {
  await fixture(page, false);
  let attempts = 0;
  const name = { ...destination, phase: "name", email, workspace_id: workspaceId };
  await page.route("**/api/auth/setup/start", (route) => {
    expect(route.request().postDataJSON()).toEqual({ token: code });
    attempts++;
    return route.fulfill({ json: name });
  });
  await page.route("**/api/auth/setup/name", (route) => {
    expect(route.request().postDataJSON()).toEqual({ id: requestId, name: "Rina" });
    return route.fulfill({ status: 204 });
  });
  await page.route("**/api/auth/setup/status", (route) =>
    route.fulfill({ json: { ...name, phase: "method" } }),
  );
  await page.goto("/enroll#" + code);
  const review = page.getByRole("button", { name: "Review invitation" });
  await expect(review).toBeVisible();
  await expect(page).toHaveURL("/enroll");
  expect(attempts).toBe(0);
  await review.click();
  await expect(page.getByText("Cedar Collective")).toBeVisible();
  await expect(page.getByText(email)).toBeVisible();
  await page.getByLabel("Display name").fill("Rina");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("button", { name: "Create passkey" })).toBeVisible();
  expect(attempts).toBe(1);
});

test("wrong account can switch privately before opening the authorized workspace", async ({
  page,
}) => {
  const state = await fixture(page);
  const status = { ...destination, phase: "existing", email, workspace_id: workspaceId };
  let matches = false;
  await page.route("**/api/auth/setup/status", (route) => route.fulfill({ json: status }));
  await page.route("**/api/accounts/me/email", (route) =>
    route.fulfill({
      json: {
        account_id: state.account,
        verified: matches ? email : "someone@example.org",
        pending: null,
      },
    }),
  );
  await page.route("**/api/auth/setup/accept", (route) => {
    expect(matches).toBe(true);
    return route.fulfill({ status: 204 });
  });
  await page.goto("/enroll");
  const signIn = page.getByRole("button", { name: "Sign in with a passkey" });
  await signIn.click();
  await expect(page.getByRole("alert")).toContainText("Choose another account");
  await expect(page.getByText("someone@example.org")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Accept invitation" })).toHaveCount(0);
  matches = true;
  await signIn.click();
  await expect(page.getByText(/Your current role will stay the same/)).toBeVisible();
  await page.getByRole("button", { name: "Open workspace" }).click();
  await expect(page).toHaveURL("/workspaces/" + workspaceId);
});

test("first-run wizard verifies email and names the first workspace before sign-in", async ({
  page,
}) => {
  const { state, prompts } = await registration(page, {
    token: code,
    name: "Maya",
    purpose: "enrollment",
  });
  state.account = requestId;
  state.role = "owner";
  state.name = "Cedar";
  const owner = {
    ...destination,
    first_owner: true,
    role: "owner",
    workspace: "Personal workspace",
  };
  let phase = "email";
  let claimed = false;
  await page.route("**/api/auth/setup/installation", (route) =>
    route.fulfill({ json: { mode: claimed ? "claimed" : "secret", email: true } }),
  );
  await page.route("**/api/auth/setup/install", (route) => {
    expect(route.request().postDataJSON()).toEqual({ secret: code });
    claimed = true;
    return route.fulfill({ json: { ...owner, phase } });
  });
  await page.route("**/api/auth/setup/status", (route) =>
    route.fulfill({
      json: { ...owner, phase, email, workspace: phase === "method" ? "Cedar" : owner.workspace },
    }),
  );
  await page.route("**/api/auth/setup/email", (route) => {
    expect(route.request().postDataJSON()).toEqual({ id: requestId, email });
    phase = "code";
    return route.fulfill({ status: 204 });
  });
  await page.route("**/api/auth/setup/confirm", (route) => {
    expect(route.request().postDataJSON()).toEqual({ id: requestId, code: "01234567" });
    phase = "name";
    return route.fulfill({ status: 204 });
  });
  await page.route("**/api/auth/setup/name", (route) => {
    expect(route.request().postDataJSON()).toEqual({
      id: requestId,
      name: "Maya",
      workspace_name: "Cedar",
    });
    phase = "method";
    return route.fulfill({ status: 204 });
  });
  await page.route("**/api/auth/setup/passkey/verify", (route) =>
    route.fulfill({ json: { generation: requestId, codes: ["SAVE-THIS-ONCE"] } }),
  );
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Welcome to Product Tree" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign in with a passkey" })).toHaveCount(0);
  await page.getByLabel("Installation secret").fill(code);
  await page.getByRole("button", { name: "Start setup" }).click();
  await expect(page).toHaveURL("/");
  expect(
    await page.evaluate(() => JSON.stringify([localStorage, sessionStorage, history.state])),
  ).not.toContain(code);
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("button", { name: "Send verification code" }).click();
  await page.getByLabel("Verification code", { exact: true }).fill("01234567");
  await page.getByRole("button", { name: "Verify email" }).click();
  await expect(page.getByRole("heading", { name: "Name your workspace" })).toBeVisible();
  await page.reload();
  await page.getByLabel("Display name").fill("Maya");
  await expect(page.getByLabel("Workspace name")).toHaveAttribute("required", "");
  await page.getByLabel("Workspace name").fill("Cedar");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText("Cedar")).toBeVisible();
  await page.getByRole("button", { name: "Create passkey" }).click();
  await expect(page.getByText("SAVE-THIS-ONCE")).toBeVisible();
  await page.getByRole("checkbox").click();
  await page.getByRole("button", { name: "Finish" }).click();
  expect(prompts()).toBe(0);
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  await expect(page).toHaveURL("/workspaces/" + workspaceId);
});

test("local first run skips the secret and supports passkeys without mail", async ({ page }) => {
  await fixture(page, false);
  await page.route("**/api/auth/setup/installation", (route) =>
    route.fulfill({ json: { mode: "local" } }),
  );
  await page.route("**/api/auth/setup/install", (route) => {
    expect(route.request().postDataJSON()).toEqual({});
    return route.fulfill({
      json: {
        ...destination,
        first_owner: true,
        phase: "name",
        role: "owner",
        password_enabled: false,
      },
    });
  });
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Start setup" })).toBeVisible();
  await expect(page.getByLabel("Installation secret")).toHaveCount(0);
  await page.getByRole("button", { name: "Start setup" }).click();
  await expect(page.getByLabel("Workspace name")).toBeVisible();
});
test("missing secret leaves a fresh deployment locked", async ({ page }) => {
  await fixture(page, false);
  await page.route("**/api/auth/setup/installation", (route) =>
    route.fulfill({ json: { mode: "locked" } }),
  );
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Setup is locked" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Start setup" })).toHaveCount(0);
});

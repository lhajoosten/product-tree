// Run inside the OpenLIT container. Use the same registration flow as its UI.
const auth = "http://127.0.0.1:3000/api/auth/";
const email = process.env.OPENLIT_EMAIL?.trim().toLowerCase();
const password = process.env.OPENLIT_PASSWORD;

async function register() {
  const csrf = await fetch(auth + "csrf", {
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  const { csrfToken } = await csrf.json();
  const cookie = csrf.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
  if (!csrf.ok || !csrfToken || !cookie) throw new Error("Missing CSRF session");

  const response = await fetch(auth + "callback/register", {
    method: "POST",
    headers: { cookie },
    body: new URLSearchParams({ email, password, csrfToken, json: "true" }),
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  if (response.ok && response.headers.getSetCookie().some(value => value.startsWith("next-auth.session-token="))) {
    console.log("Created the OpenLIT account.");
    return;
  }
  // NextAuth also returns 401 for other registration failures. Only this
  // specific OpenLIT 2.2.0 error means the requested account already exists.
  if (response.status === 401) {
    const { url } = await response.json();
    const error = new URL(url).searchParams.get("error");
    if (error === "Error: User already exists! Please signin!") {
      console.log("OpenLIT account already exists. Credentials unchanged.");
      return;
    }
  }
  throw new Error("Registration rejected");
}

if (!email || !password) {
  console.error("Set OPENLIT_EMAIL and OPENLIT_PASSWORD in the repository root .env file.");
  process.exitCode = 1;
} else if (Buffer.byteLength(password) > 72 || /[\r\n]/.test(password)) {
  console.error("Use a single-line password of at most 72 bytes for OpenLIT's bcrypt login.");
  process.exitCode = 1;
} else {
  try {
    await register();
  } catch {
    // Registration errors and redirects may contain private account details.
    console.error("OpenLIT registration failed. Check service health, email and password requirements.");
    process.exitCode = 1;
  }
}

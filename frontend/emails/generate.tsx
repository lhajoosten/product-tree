import { readFile, writeFile } from "node:fs/promises";
import * as React from "react";
import { render, toPlainText, pretty } from "react-email";
import {
  WorkspaceInvitation,
  RecoverAccount,
  PasswordChanged,
  ResetPassword,
  EmailChanged,
  VerifyEmail,
} from "./account.tsx";

const directory = new URL("../../backend/app/modules/authn/templates/", import.meta.url);
const check = process.argv.includes("--check");

async function output(filename: string, content: string) {
  const file = new URL(filename, directory);
  const expected = content.trim() + "\n";
  if (!check) {
    await writeFile(file, expected);
    return;
  }
  if ((await readFile(file, "utf8")) !== expected)
    throw new Error(`Stale ${filename}. Run pnpm generate:emails.`);
}

const templates = {
  invite: <WorkspaceInvitation link="{{invitation_link}}" />,
  recovery: <RecoverAccount link="{{recovery_link}}" />,
  reset: <ResetPassword link="{{reset_link}}" />,
  password: <PasswordChanged />,
  verify: <VerifyEmail code="{{verification_code}}" />,
  changed: <EmailChanged />,
};

for (const [name, template] of Object.entries(templates)) {
  const html = await render(template);
  await output(name + ".html", await pretty(html));
  await output(name + ".txt", toPlainText(html));
}

import { createFileRoute } from "@tanstack/react-router";
import { Page } from "@/core/components/App";
import { PasswordReset } from "@/features/identity/components/PasswordReset";

export const Route = createFileRoute("/reset-password")({
  component: ResetPage,
});

function ResetPage() {
  return (
    <Page layout="account" brandOnly>
      <PasswordReset />
    </Page>
  );
}

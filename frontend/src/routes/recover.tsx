import { createFileRoute } from "@tanstack/react-router";
import { Page } from "@/core/components/App";
import { PasskeyRecovery } from "@/features/identity/components/PasskeyRecovery";

function RecoveryPage() {
  return (
    <Page layout="account" brandOnly>
      <PasskeyRecovery />
    </Page>
  );
}

export const Route = createFileRoute("/recover")({ component: RecoveryPage });

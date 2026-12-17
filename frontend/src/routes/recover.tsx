import { createFileRoute } from "@tanstack/react-router";
import { Page } from "@/core/components/App";
import { GuidedRecovery } from "@/features/identity/components/GuidedRecovery";

function RecoveryPage() {
  return (
    <Page layout="account" brandOnly>
      <GuidedRecovery />
    </Page>
  );
}

export const Route = createFileRoute("/recover")({ component: RecoveryPage });

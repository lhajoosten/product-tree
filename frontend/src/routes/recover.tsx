import { createFileRoute } from "@tanstack/react-router";
import { Page } from "../App";
import { PasskeyRecovery } from "../identity/components/PasskeyRecovery";

function RecoveryPage() {
  return (
    <Page>
      <PasskeyRecovery />
    </Page>
  );
}

export const Route = createFileRoute("/recover")({ component: RecoveryPage });

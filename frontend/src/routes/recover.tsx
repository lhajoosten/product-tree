import { createFileRoute } from "@tanstack/react-router";

import { PasskeyRecovery } from "../identity/PasskeyRecovery";

function RecoveryPage() {
  return <PasskeyRecovery />;
}

export const Route = createFileRoute("/recover")({ component: RecoveryPage });

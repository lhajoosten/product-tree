import { createFileRoute } from "@tanstack/react-router";

import { Enrollment } from "../identity/Enrollment";

function RecoveryPage() {
  return <Enrollment recovery />;
}

export const Route = createFileRoute("/recover")({ component: RecoveryPage });

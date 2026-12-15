import { createFileRoute } from "@tanstack/react-router";

import { Enrollment } from "../identity/Enrollment";

function EnrollmentPage() {
  return <Enrollment />;
}

export const Route = createFileRoute("/enroll")({ component: EnrollmentPage });

import { createFileRoute } from "@tanstack/react-router";

import { Page } from "../App";
import { Enrollment } from "../identity/Enrollment";

function EnrollmentPage() {
  return (
    <Page>
      <Enrollment />
    </Page>
  );
}

export const Route = createFileRoute("/enroll")({ component: EnrollmentPage });

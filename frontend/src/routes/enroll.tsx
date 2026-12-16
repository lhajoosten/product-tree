import { createFileRoute } from "@tanstack/react-router";
import { Page } from "@/core/components/App";
import { Enrollment } from "@/features/identity/components/Enrollment";

function EnrollmentPage() {
  return (
    <Page layout="account" brandOnly>
      <Enrollment />
    </Page>
  );
}

export const Route = createFileRoute("/enroll")({ component: EnrollmentPage });

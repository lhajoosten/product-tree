import { PasswordAccess } from "./PasswordAccess";
import { actionButton } from "@/core/ui/controls";
import { Button } from "@/core/ui/Button";
import { Link, useRouter, useRouterState } from "@tanstack/react-router";
import { CircleHelp } from "@/core/icons";
import { AccountLayout } from "./AccountLayout";
import { Page } from "@/core/components/App";
import { PageState } from "@/core/components/PageState";
import { describeIdentityFailure } from "@/features/identity/lib/feedback";
import type { IdentityFeedback } from "@/features/identity/lib/feedback";
import { useIdentityRecovery } from "@/features/identity/hooks/use-identity-recovery";

export function RequestReference({ requestId }: { requestId?: string }) {
  return requestId && <p className="break-all text-xs text-muted">Request ID {requestId}</p>;
}

export function ActionFeedback({
  feedback,
  busy,
  verify,
}: {
  feedback: IdentityFeedback;
  busy?: boolean;
  verify?: (method?: "password") => void;
}) {
  return (
    <div className="space-y-2 rounded-lg border border-divider bg-inset p-3 wrap-anywhere">
      {feedback.kind === "notice" ? (
        <output className="block text-sm text-muted">{feedback.message}</output>
      ) : (
        <p role="alert" className="text-sm text-error">
          {feedback.message}
        </p>
      )}
      <RequestReference requestId={feedback.requestId} />
      {feedback.kind === "verify" && verify && (
        <div className="flex flex-wrap gap-2">
          <Button
            loading={busy}
            type="button"
            className={actionButton({ tone: "secondary" })}
            onClick={() => verify()}
          >
            Verify with a passkey
          </Button>
          <PasswordAccess
            disabled={busy}
            purpose="reauthenticate"
            complete={() => verify("password")}
          />
        </div>
      )}
    </div>
  );
}

export function AccessFeedback() {
  const feedback = useIdentityRecovery()?.state.accessFeedback;
  return feedback ? <ActionFeedback feedback={feedback} /> : null;
}

export function IdentityLoadError({ error }: { error: unknown }) {
  const router = useRouter();
  const retrying = useRouterState({ select: (state) => state.isLoading });
  const feedback = describeIdentityFailure(
    error,
    "Your session or workspace could not be checked.",
  );
  return (
    <Page layout="account" brandOnly>
      <AccountLayout illustrated={false}>
        <CircleHelp
          aria-hidden="true"
          className="mb-5 size-11 rounded-full bg-badge p-2.5 text-selection-ink"
        />
        <PageState
          heading="Unable to load your workspace"
          kind="error"
          message={feedback.message}
          retrying={retrying}
          onRetry={() => void router.invalidate()}
        />
        <Link
          to="/"
          className="my-2 flex min-h-11 items-center justify-center rounded-lg text-sm font-medium text-link hover:underline"
        >
          ← Back to workspaces
        </Link>
        <RequestReference requestId={feedback.requestId} />
      </AccountLayout>
    </Page>
  );
}

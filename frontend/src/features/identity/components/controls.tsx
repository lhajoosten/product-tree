import { actionButton } from "@/core/ui/controls";
import { Button } from "@/core/ui/Button";
import { useRouter, useRouterState } from "@tanstack/react-router";
import { Page } from "@/core/components/App";
import { PageState } from "@/core/components/PageState";
import { describeIdentityFailure } from "@/features/identity/lib/feedback";
import type { IdentityFeedback } from "@/features/identity/lib/feedback";
import { useIdentityRecovery } from "@/features/identity/hooks/use-identity-recovery";

export function RequestReference({ requestId }: { requestId?: string }) {
  return requestId && <p className="break-all text-xs text-stone-700">Request ID {requestId}</p>;
}

export function ActionFeedback({
  feedback,
  busy,
  verify,
}: {
  feedback: IdentityFeedback;
  busy?: boolean;
  verify?: () => void;
}) {
  return (
    <div className="space-y-2">
      {feedback.kind === "notice" ? (
        <output className="block text-sm text-stone-700">{feedback.message}</output>
      ) : (
        <p role="alert" className="text-sm text-red-800">
          {feedback.message}
        </p>
      )}
      <RequestReference requestId={feedback.requestId} />
      {feedback.kind === "verify" && verify && (
        <Button
          loading={busy}
          type="button"
          className={actionButton({ tone: "secondary" })}
          onClick={verify}
        >
          Verify with a passkey
        </Button>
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
    <Page>
      <PageState
        heading="Unable to load your workspace"
        kind="error"
        message={feedback.message}
        retrying={retrying}
        onRetry={() => void router.invalidate()}
      />
      <RequestReference requestId={feedback.requestId} />
    </Page>
  );
}

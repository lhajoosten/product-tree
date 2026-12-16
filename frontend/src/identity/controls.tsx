import { Button } from "../components/Button";
import { useRouter, useRouterState } from "@tanstack/react-router";
import type { FormEvent } from "react";

import { Page } from "../App";
import { PageState } from "../PageState";
import { describeIdentityFailure } from "./action";
import type { IdentityFeedback } from "./action";
import { useIdentityRecovery } from "./recovery";

export const buttonClass =
  "rounded-md bg-teal-800 px-3 py-2 text-sm font-medium text-white hover:bg-teal-900 disabled:opacity-60";
export const secondaryClass =
  "rounded-md border border-stone-300 bg-white px-3 py-2 text-sm font-medium hover:bg-stone-100 disabled:opacity-60";
export const inputClass = "w-full rounded-md border border-stone-400 bg-white px-3 py-2 text-sm";
export const linkClass = "text-teal-800 underline underline-offset-4";

export function field(event: FormEvent<HTMLFormElement>, name: string) {
  event.preventDefault();
  const value = new FormData(event.currentTarget).get(name);
  return typeof value === "string" ? value.trim() : "";
}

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
        <Button loading={busy} type="button" className={secondaryClass} onClick={verify}>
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

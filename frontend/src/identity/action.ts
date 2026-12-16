import { useActionFeedback, type Action } from "../Feedback";
import { useRouter } from "@tanstack/react-router";
import { useState, useRef } from "react";

import { ApiRequestError } from "../api/failure";
import type { ApiFailure } from "../api/generated/types.gen";
import { signInWithPasskey } from "../api/identity";
import { useIdentityRecovery } from "./recovery";

type FeedbackKind = "error" | "sign-in" | "verify" | "access" | "notice";

export type IdentityFeedback = {
  kind: FeedbackKind;
  message: string;
  requestId?: string;
};

const problems: Partial<Record<ApiFailure["code"], Omit<IdentityFeedback, "requestId">>> = {
  authentication_required: { kind: "sign-in", message: "Your session ended. Sign in again." },
  fresh_authentication_required: {
    kind: "verify",
    message: "Verify your passkey, then submit your change again.",
  },
  permission_denied: { kind: "access", message: "You no longer have permission for this action." },
  workspace_resource_not_found: {
    kind: "access",
    message: "This workspace or resource is unavailable.",
  },
  request_origin_rejected: {
    kind: "error",
    message: "Open the app using its configured address and try again.",
  },
  specification_changed: {
    kind: "error",
    message: "The draft changed. Copy your edits, then reload to review the latest revision.",
  },
  estimate_required: { kind: "error", message: "Estimate this PBI before adding it to a sprint." },
  estimate_changed: {
    kind: "error",
    message: "The estimate changed. Reload the PBI before editing.",
  },
  policy_changed: {
    kind: "error",
    message:
      "The policy or affected work changed. Reopen product policy to review the latest rules.",
  },
  sprint_name_taken: {
    kind: "error",
    message: "This product already has a sprint with that name.",
  },
  sprint_conflict: {
    kind: "error",
    message: "This PBI belongs to another sprint. Remove it there first.",
  },
  backlog_changed: {
    kind: "error",
    message: "The backlog changed. Review the saved order before moving an item again.",
  },
  assignment_changed: {
    kind: "error",
    message: "The planned release changed. Review the current assignment before saving again.",
  },
  product_name_taken: {
    kind: "error",
    message: "This workspace already has a product with that name. Choose another name.",
  },
  identity_conflict: {
    kind: "error",
    message:
      "This change conflicts with the current account or membership. Review the current state and try again.",
  },
  last_owner_required: { kind: "error", message: "The workspace must have an Owner." },
  data_integrity: {
    kind: "error",
    message:
      "This change conflicts with existing data. Refresh the page and review the current state.",
  },
  authentication_rate_limited: {
    kind: "error",
    message: "Too many attempts. Wait a few minutes and try again.",
  },
  authentication_unavailable: {
    kind: "error",
    message: "Sign-in is currently unavailable. Try again later.",
  },
  validation_error: {
    kind: "error",
    message: "Check the form values and try again.",
  },
  database_error: {
    kind: "error",
    message: "The service could not complete the request. Try again later.",
  },
  unexpected: {
    kind: "error",
    message: "The service encountered an unexpected error. Try again or share the request ID.",
  },
};

const transportMessages = {
  network:
    "The service could not be reached. Check the connection and review the current state before retrying.",
  timeout: "The request timed out. Review the current state before retrying.",
  malformed:
    "The service returned an unexpected response. Review the current state before retrying.",
};

export function describeIdentityFailure(error: unknown, fallback: string): IdentityFeedback {
  if (error instanceof DOMException && error.name === "NotAllowedError") {
    return { kind: "error", message: "The passkey request was canceled or timed out. Try again." };
  }
  if (!(error instanceof ApiRequestError)) return { kind: "error", message: fallback };

  const { failure, requestId } = error;
  if (failure.kind !== "rejected") {
    return { kind: "error", message: transportMessages[failure.kind], requestId };
  }
  const problem = problems[failure.problem.code];
  return { ...(problem ?? { kind: "error", message: fallback }), requestId };
}

// Recovery owns the next access check. Other failures can include a lost
// response after a commit, so reconcile the visible data before resubmission.
export function shouldRefreshAfterFailure(error: unknown) {
  const { kind } = describeIdentityFailure(error, "");
  return kind !== "sign-in" && kind !== "access" && kind !== "verify";
}

export function useIdentityAction() {
  const router = useRouter();
  const track = useActionFeedback();
  const recovery = useIdentityRecovery();
  const [pending, setPending] = useState<string>();
  const running = useRef(false);
  const [feedback, setFeedback] = useState<IdentityFeedback | null>(null);

  async function handleFailure(result: IdentityFeedback) {
    if (result.kind === "access" && recovery) recovery.showAccessFeedback(result);
    else setFeedback(result);

    if (result.kind === "sign-in") recovery?.expire(result.requestId);
    if (result.kind === "sign-in" || result.kind === "access") {
      await router.invalidate({ sync: true });
    }
  }

  async function run(
    action: Action,
    fallback: string,
    { success, target = "submit" }: { success?: string; target?: string } = {},
  ) {
    if (running.current) return;
    running.current = true;
    setPending(target);
    if (target !== "verify") setFeedback(null);
    if (recovery?.state.accessFeedback) recovery.showAccessFeedback();
    try {
      await track(action, success);
    } catch (failure) {
      await handleFailure(describeIdentityFailure(failure, fallback));
    } finally {
      running.current = false;
      setPending(undefined);
    }
  }

  function verify() {
    return run(
      async () => {
        await signInWithPasskey(true);
        await router.invalidate({ sync: true });
        setFeedback({ kind: "notice", message: "Passkey verified. Submit your change again." });
      },
      "Could not verify your passkey. Try again.",
      { target: "verify" },
    );
  }

  return { busy: pending !== undefined, pending, feedback, run, verify };
}

import { PasskeyAlreadyRegistered } from "@/api/identity";
import { ApiRequestError } from "@/api/failure";
import type { ApiFailure } from "@/api/generated/types.gen";

type FeedbackKind = "error" | "sign-in" | "verify" | "access" | "notice";

export type IdentityFeedback = {
  kind: FeedbackKind;
  message: string;
  requestId?: string;
};

const problems: Partial<Record<ApiFailure["code"], Omit<IdentityFeedback, "requestId">>> = {
  password_rejected: {
    kind: "error",
    message:
      "Choose a different password of at least 15 characters. Avoid common or compromised passwords.",
  },
  agent_unavailable: {
    kind: "error",
    message: "The local agent could not answer. Check that LM Studio is running and try again.",
  },
  email_unavailable: { kind: "error", message: "Choose a different email address." },
  email_delivery_failed: {
    kind: "error",
    message: "Couldn’t send the email. Try again later or contact your operator.",
  },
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
    message: "The draft changed. Review the saved version before discarding your edits.",
  },
  estimate_required: { kind: "error", message: "Estimate this PBI before adding it to a sprint." },
  restore_parent: { kind: "error", message: "Restore the parent first, then try this item again." },
  restore_conflict: {
    kind: "error",
    message: "Review the current plan, criteria and execution before restoring this work.",
  },
  move_changed: {
    kind: "error",
    message:
      "This move is no longer available. Close and reopen Move to review both parents, planning and task progress.",
  },
  note_resolved: {
    kind: "error",
    message: "This entry has already been resolved. Review the saved history.",
  },
  release_blocked: {
    kind: "error",
    message: "Release scope locked or verification changed. Review the current release.",
  },
  description_changed: {
    kind: "error",
    message: "This description changed. Copy your draft and cancel to review the saved value.",
  },
  name_changed: {
    kind: "error",
    message: "This name changed. Close Rename and review the current name before trying again.",
  },
  estimate_changed: {
    kind: "error",
    message: "The estimate changed. Review the current value before saving again.",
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
    message:
      "Sprint membership changed. This PBI may be in another sprint or unassigned. Review the current plan and try again.",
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
  last_passkey_required: {
    kind: "error",
    message: "Add another passkey before revoking this one.",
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
  if (error instanceof PasskeyAlreadyRegistered) {
    return {
      kind: "error",
      message:
        "This authenticator already has a passkey for your account. Choose another device or password manager.",
    };
  }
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

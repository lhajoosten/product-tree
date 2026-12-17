import { useState, useEffect } from "react";
import { changeInvitation } from "@/api/invitations";
import type { InvitationDirectory } from "@/api/generated/types.gen";
import { Button } from "@/core/ui/Button";
import { actionButton } from "@/core/ui/controls";
import { roles } from "../lib/roles";
import { useInvitationOwnerCheck } from "../hooks/use-invitation-owner-check";
import { useIdentityAction } from "../hooks/use-identity-action";
import { ActionFeedback } from "./controls";

const labels = { pending: "Sending…", sent: "Sent", failed: "Delivery failed" };
type Props = {
  workspaceId: string;
  accountId: string;
  directory: InvitationDirectory;
  refresh: () => void;
};
type Change = { id: string; action: "resend" | "revoke" };

export function PendingInvitations({ workspaceId, accountId, directory, refresh }: Props) {
  const { busy, run, feedback, verify } = useIdentityAction();
  const [change, setChange] = useState<Change>();
  const check = useInvitationOwnerCheck(workspaceId, accountId, busy);
  const sending = directory.pending.some((item) => item.delivery === "pending");
  useEffect(() => {
    if (!sending) return undefined;
    // Check once after background delivery, without keeping idle sessions alive.
    const timer = setTimeout(refresh, 2000);
    return () => clearTimeout(timer);
  }, [sending, refresh]);
  function apply({ id, action }: Change) {
    void run(async () => {
      if (!(await check())) return;
      await changeInvitation(workspaceId, id, action);
      setChange(undefined);
      refresh();
    }, "This invitation may have expired or changed. Refresh the list and try again.");
  }
  return (
    <section aria-labelledby="pending-invitations" className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-semibold" id="pending-invitations">
          Pending invitations
        </h2>
        <button
          type="button"
          className="text-sm font-medium text-link hover:underline"
          disabled={busy}
          onClick={refresh}
        >
          Refresh
        </button>
      </div>
      {feedback && <ActionFeedback feedback={feedback} busy={busy} verify={verify} />}
      {directory.pending.length === 0 ? (
        <p className="text-sm text-muted">No pending invitations.</p>
      ) : (
        <ul className="divide-y divide-divider rounded-xl border border-divider bg-raised">
          {directory.pending.map((item) => (
            <li
              key={item.id}
              className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm"
            >
              <div className="min-w-0 space-y-1">
                <p className="font-medium wrap-anywhere">{item.email}</p>
                <p className="text-muted">
                  {roles[item.role]} · {labels[item.delivery]} · Expires{" "}
                  <time dateTime={item.expires_at}>
                    {new Date(item.expires_at).toLocaleString()}
                  </time>
                </p>
              </div>
              {change?.id === item.id ? (
                <div className="flex flex-wrap items-center gap-2">
                  <p>
                    {change.action === "resend"
                      ? "Send a new one-hour link?"
                      : "Revoke this invitation?"}{" "}
                    The old link and unfinished setup will stop working.
                  </p>
                  <button
                    type="button"
                    disabled={busy}
                    className={actionButton({ tone: "secondary" })}
                    onClick={() => setChange(undefined)}
                  >
                    Cancel
                  </button>
                  <Button
                    type="button"
                    loading={busy}
                    className={actionButton()}
                    onClick={() => apply(change)}
                  >
                    {change.action === "resend" ? "Send new link" : "Confirm revoke"}
                  </Button>
                </div>
              ) : (
                <div className="flex gap-2">
                  {directory.enabled && (
                    <button
                      type="button"
                      className={actionButton({ tone: "secondary" })}
                      disabled={busy}
                      onClick={() => setChange({ id: item.id, action: "resend" })}
                    >
                      Resend
                    </button>
                  )}
                  <button
                    type="button"
                    className={actionButton({ tone: "secondary" })}
                    disabled={busy}
                    onClick={() => setChange({ id: item.id, action: "revoke" })}
                  >
                    Revoke
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

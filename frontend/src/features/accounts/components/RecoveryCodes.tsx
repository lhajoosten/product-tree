import { useState } from "react";
import { useRouter } from "@tanstack/react-router";
import type { CodeStatus, IssuedCodes } from "@/api/generated/types.gen";
import { issueRecoveryCodes } from "@/api/recovery-codes";
import { Button } from "@/core/ui/Button";
import { SaveCodes } from "@/features/identity/components/SaveCodes";
import { actionButton } from "@/core/ui/controls";
import { ActionFeedback } from "@/features/identity/components/controls";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";
import { shouldRefreshAfterFailure } from "@/features/identity/lib/feedback";

function CodeControls({
  status,
  show,
}: {
  status: CodeStatus;
  show: (receipt: IssuedCodes) => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const { run, verify, feedback, busy } = useIdentityAction();
  const router = useRouter();
  function generate() {
    void run(async () => {
      try {
        const receipt = await issueRecoveryCodes(status);
        await router.invalidate({ sync: true });
        show(receipt);
        setConfirm(false);
      } catch (error) {
        if (shouldRefreshAfterFailure(error)) await router.invalidate({ sync: true });
        throw error;
      }
    }, "Refresh the list and generate a new set if you did not save the codes.");
  }
  return (
    <>
      {feedback && <ActionFeedback feedback={feedback} busy={busy} verify={verify} />}
      {confirm ? (
        <div className="space-y-3 rounded-lg border border-divider bg-inset p-4">
          <p>Replace your recovery codes? All previous codes will stop working immediately.</p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              disabled={busy}
              className={actionButton({ tone: "secondary" })}
              onClick={() => setConfirm(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              loading={busy}
              className={actionButton({ tone: "danger" })}
              onClick={generate}
            >
              Confirm replacement
            </Button>
          </div>
        </div>
      ) : (
        <Button
          type="button"
          loading={busy}
          className={actionButton({ tone: "secondary" })}
          onClick={() => (status.remaining ? setConfirm(true) : generate())}
        >
          {status.remaining ? "Replace recovery codes" : "Generate recovery codes"}
        </Button>
      )}
    </>
  );
}

export function RecoveryCodes({ status }: { status: CodeStatus }) {
  const [receipt, setReceipt] = useState<IssuedCodes | null>(null);
  if (receipt && receipt.generation !== status.generation) setReceipt(null);
  return (
    <section aria-labelledby="recovery-codes" className="space-y-4">
      <div className="space-y-1">
        <h2 id="recovery-codes" className="text-lg font-semibold">
          Recovery codes
        </h2>
        <p className="text-sm text-muted">
          Each code can be used once with your verified email to recover access. Replace your codes
          if you lose the saved copy.
        </p>
      </div>
      <p className="text-sm font-medium">
        {status.remaining} {status.remaining === 1 ? "code" : "codes"} remaining
      </p>
      <CodeControls key={status.generation} status={status} show={setReceipt} />
      {receipt && receipt.generation === status.generation && (
        <SaveCodes codes={receipt.codes} close={() => setReceipt(null)} />
      )}
    </section>
  );
}

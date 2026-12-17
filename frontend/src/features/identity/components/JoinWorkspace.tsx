import { actionButton } from "@/core/ui/controls";
import { useAppForm } from "@/core/form/use-app-form";
import { useQueryClient } from "@tanstack/react-query";
import { freshSession } from "@/features/identity/lib/session-query";
import { Button } from "@/core/ui/Button";
import { useRouter } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { PageHeading } from "@/core/components/PageHeading";
import type { AccountSummary } from "@/api/generated/types.gen";
import { acceptInvitation } from "@/api/identity";
import { GrantCode } from "./GrantCode";
import { useGrantCode } from "@/features/identity/hooks/use-grant-code";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";
import { ActionFeedback, AccessFeedback } from "./controls";
import { useIdentityDraft } from "@/features/identity/hooks/use-identity-draft";
import { useIdentityRecovery } from "@/features/identity/hooks/use-identity-recovery";

export function JoinWorkspace({
  account,
  onAccepted,
}: {
  account: AccountSummary;
  onAccepted: () => void;
}) {
  const client = useQueryClient();
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const recovery = useIdentityRecovery();
  const draft = useIdentityDraft("workspace-invitation");
  const code = useGrantCode(draft.value, draft.set);
  const entry = useAppForm({ defaultValues: {}, onSubmit: submit });
  function submit(): Promise<void> {
    return run(
      () =>
        code.submit(async (grant) => {
          // Another tab may have replaced the session since the account was displayed.
          const current = await freshSession(client);
          if (!form.current) return;
          if (current?.account.id !== account.id) {
            if (current === null) recovery?.expire();
            await router.invalidate({ sync: true });
            return;
          }
          await acceptInvitation(grant);
          setRefreshing(true);
          onAccepted();
          await leave();
        }),
      "Could not accept the invitation. Try again.",
    );
  }

  const { busy, feedback, run } = useIdentityAction();
  const [refreshing, setRefreshing] = useState(false);
  function leave() {
    draft.clear();
    return router.navigate({ to: "/", replace: true });
  }
  if (refreshing) return <output>Invitation accepted. Refreshing workspaces…</output>;
  return (
    <div className="mx-auto max-w-sm space-y-5">
      <PageHeading focus>Join with a code</PageHeading>
      <p className="wrap-anywhere text-muted">Signed in as {account.name}</p>
      <form
        ref={form}
        className="space-y-5"
        autoComplete="off"
        onSubmit={(event) => {
          event.preventDefault();
          void entry.handleSubmit();
        }}
      >
        <GrantCode
          label="Invitation code"
          code={code}
          disabled={busy}
          hint="If this invitation requires email verification, verify your address in My profile first."
        />
        <AccessFeedback />
        {feedback && <ActionFeedback feedback={feedback} />}
        <div className="flex flex-wrap gap-3">
          <Button loading={busy} type="submit" className={actionButton()}>
            Accept invitation
          </Button>
          <button
            type="button"
            disabled={busy}
            className={actionButton({ tone: "secondary" })}
            onClick={() => void leave()}
          >
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}

import { ProfileEmail } from "./ProfileEmail";
import { useRouter } from "@tanstack/react-router";
import { z } from "zod";
import { updateDisplayName } from "@/api/accounts";
import { ApiRequestError } from "@/api/failure";
import type { AccountSummary, EmailStatus } from "@/api/generated/types.gen";
import { PageHeading } from "@/core/components/PageHeading";
import { FormTextField } from "@/core/form/fields";
import { useAppForm } from "@/core/form/use-app-form";
import { notifyError } from "@/core/notifications";
import { accountKey, skipped, useAppMutation } from "@/core/query/query";
import { Avatar } from "@/core/ui/Avatar";
import { Button } from "@/core/ui/Button";
import { actionButton } from "@/core/ui/controls";
import { ActionFeedback } from "@/features/identity/components/controls";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";

const profile = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Enter a display name.")
    .refine((name) => Array.from(name).length <= 120, "Use at most 120 characters."),
});

export function Profile({
  account,
  email,
  onClose,
}: {
  email: EmailStatus;
  account: AccountSummary;
  onClose: () => void;
}) {
  const router = useRouter();
  const { busy, feedback, run } = useIdentityAction();
  const mutation = useAppMutation({
    mutationKey: [...accountKey(account.id), "profile"],
    mutationFn: (name: string) => updateDisplayName(account.id, name),
    onError: async (error) => {
      if (error instanceof ApiRequestError && error.code === "identity_conflict") {
        await router.invalidate({ sync: true });
        notifyError("The signed-in account changed. Your edits were discarded.");
      }
    },
  });
  const form = useAppForm({
    defaultValues: { name: account.name },
    validators: { onSubmit: profile },
    onSubmit: ({ value }) =>
      run(
        async () => {
          if ((await mutation.run(profile.parse(value).name)) === skipped) return false;
          onClose();
          return true;
        },
        "Could not save your display name. Try again.",
        { success: "Display name saved." },
      ),
  });

  return (
    <div data-view="profile" className="mx-auto mt-7 max-w-[540px] space-y-6 sm:mt-10">
      <PageHeading focus>My profile</PageHeading>
      <div className="flex items-center gap-3 border-b border-divider pb-5">
        <Avatar name={account.name} />
        <p className="min-w-0 font-semibold wrap-anywhere">{account.name}</p>
      </div>
      <form.AppForm>
        <form
          className="space-y-6"
          onSubmit={(event) => {
            event.preventDefault();
            void form.handleSubmit();
          }}
        >
          <form.Field name="name">
            {(field) => (
              <FormTextField
                field={field}
                label="Display name"
                disabled={busy}
                description="People in all your workspaces can see this name."
              />
            )}
          </form.Field>
          {feedback && <ActionFeedback feedback={feedback} />}
          <div className="flex flex-wrap justify-end gap-3">
            <Button
              type="button"
              className={actionButton({ tone: "secondary" })}
              disabled={busy}
              onClick={onClose}
            >
              Cancel
            </Button>
            <form.SubmitButton className={actionButton()}>Save changes</form.SubmitButton>
          </div>
        </form>
      </form.AppForm>
      <ProfileEmail
        status={email}
        key={email.pending ? "pending:" + email.pending : (email.verified ?? "empty")}
      />
    </div>
  );
}

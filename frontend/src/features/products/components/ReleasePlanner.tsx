import { actionButton } from "@/core/ui/controls";
import { useAppForm, useStore } from "@/core/form/use-app-form";
import { Button } from "@/core/ui/Button";
import { useReleaseAssignment } from "@/features/products/hooks/use-release-assignment";
import { Select } from "@/core/ui/Select";
import type { Item } from "@/api/generated/types.gen";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";
import { ActionFeedback } from "@/features/identity/components/controls";
import type { Branch } from "@/features/products/lib/hierarchy";

function AssignmentForm({
  current,
  releases,
  save,
  busy,
  loading,
}: {
  current: string | null;
  releases: Item[];
  save: (destination: string | null) => Promise<void>;
  busy: boolean;
  loading: boolean;
}) {
  const form = useAppForm({
    defaultValues: { destination: current },
    onSubmit: async ({ value: { destination } }) => {
      if (!busy && destination !== current) await save(destination);
    },
  });
  const destination = useStore(form.store, (state) => state.values.destination);
  return (
    <form
      className="mt-2 flex flex-wrap items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <Select
        label="Move to"
        disabled={busy}
        value={destination ?? ""}
        onValueChange={(value) => form.setFieldValue("destination", value || null)}
        options={[
          { value: "", label: "Unscheduled" },
          ...releases.map((item) => ({ value: item.id, label: item.name })),
        ]}
      />
      <Button
        loading={loading}
        className={actionButton({ tone: "secondary" })}
        disabled={busy || destination === current}
      >
        Save assignment
      </Button>
    </form>
  );
}

export function ReleasePlanner({
  accountId,
  workspaceId,
  productId,
  current,
  releases,
  editable,
}: {
  accountId: string;
  workspaceId: string;
  productId: string;
  current: Pick<Branch, "id" | "release">;
  releases: Item[];
  editable: boolean;
}) {
  const mutation = useReleaseAssignment(accountId, workspaceId, productId);
  const action = useIdentityAction();
  const release = releases.find((r) => r.id === current.release);
  function save(destination: string | null) {
    return action.run(async () => {
      await mutation.run({
        id: current.id,
        body: { expected_release_id: current.release, release_id: destination },
      });
    }, "Could not save this assignment. Review the current release before retrying.");
  }
  return (
    <section className="mt-3 max-w-lg space-y-1 border-y border-divider py-3">
      <h2 className="text-sm font-semibold">Planned release</h2>
      <p aria-live="polite" className="font-medium text-link">
        {release?.name ?? "Unscheduled"}
      </p>
      {editable && releases.length > 0 && (
        <AssignmentForm
          key={current.release ?? "unscheduled"}
          current={current.release}
          releases={releases}
          busy={action.busy || mutation.busy}
          loading={action.busy}
          save={save}
        />
      )}
      {action.feedback && <ActionFeedback feedback={action.feedback} />}
    </section>
  );
}

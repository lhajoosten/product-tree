import { Button } from "@/core/ui/Button";
import { useReleaseAssignment } from "@/features/products/hooks/use-release-assignment";
import { Select } from "@/core/ui/Select";
import { useState } from "react";
import type { Item } from "@/api/generated/types.gen";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";
import { ActionFeedback } from "@/features/identity/components/controls";
import { buttonClass } from "@/features/identity/lib/forms";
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
  save: (destination: string | null) => void;
  busy: boolean;
  loading: boolean;
}) {
  const [destination, setDestination] = useState(current);
  return (
    <form
      className="mt-4 flex flex-wrap items-end gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy && destination !== current) save(destination);
      }}
    >
      <Select
        label="Move to"
        disabled={busy}
        value={destination ?? ""}
        onValueChange={(value) => setDestination(value || null)}
        options={[
          { value: "", label: "Unscheduled" },
          ...releases.map((item) => ({ value: item.id, label: item.name })),
        ]}
      />
      <Button loading={loading} className={buttonClass} disabled={busy || destination === current}>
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
  current: Branch;
  releases: Item[];
  editable: boolean;
}) {
  const mutation = useReleaseAssignment(accountId, workspaceId, productId, current.id);
  const action = useIdentityAction();
  const release = releases.find((r) => r.id === current.release);
  function save(destination: string | null) {
    void action.run(async () => {
      await mutation.run({ expected_release_id: current.release, release_id: destination });
    }, "Could not save this assignment. Review the current release before retrying.");
  }
  return (
    <section className="mt-6 max-w-lg space-y-3 rounded-xl border border-[#d7e4dc] p-5">
      <h2 className="text-sm font-semibold">Planned release</h2>
      <p aria-live="polite" className="font-medium text-teal-900">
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

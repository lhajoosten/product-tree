import { Button } from "../components/Button";
import { useRouter } from "@tanstack/react-router";
import { Select } from "../components/Select";
import { useState } from "react";
import { ApiRequestError } from "../api/failure";
import type { Item } from "../api/generated/types.gen";
import { reschedulePbi } from "../api/tree";
import { useIdentityAction } from "../identity/action";
import { ActionFeedback, buttonClass } from "../identity/controls";
import type { Branch } from "./hierarchy";

function AssignmentForm({
  current,
  releases,
  save,
  busy,
}: {
  current: string | null;
  releases: Item[];
  save: (destination: string | null) => void;
  busy: boolean;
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
      <Button loading={busy} className={buttonClass} disabled={destination === current}>
        Save assignment
      </Button>
    </form>
  );
}

export function ReleasePlanner({
  workspaceId,
  productId,
  current,
  releases,
  editable,
}: {
  workspaceId: string;
  productId: string;
  current: Branch;
  releases: Item[];
  editable: boolean;
}) {
  const router = useRouter();
  const action = useIdentityAction();
  const release = releases.find((r) => r.id === current.release);
  function save(destination: string | null) {
    void action.run(
      async () => {
        try {
          await reschedulePbi(workspaceId, productId, current.id, {
            expected_release_id: current.release,
            release_id: destination,
          });
        } catch (error) {
          if (error instanceof ApiRequestError && error.code === "assignment_changed")
            await router.invalidate({ sync: true });
          throw error;
        }
        await router.invalidate({ sync: true });
      },
      "Could not save this assignment. Review the current release before retrying.",
      { success: "Release assignment saved." },
    );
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
          busy={action.busy}
          save={save}
        />
      )}
      {action.feedback && <ActionFeedback feedback={action.feedback} />}
    </section>
  );
}

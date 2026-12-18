import { useState } from "react";
import type { SprintPlan, Draft, TreeSnapshot, WorkspaceSummary } from "@/api/generated/types.gen";
import { SprintMove } from "./SprintMove";
import { useSprintMembership, type SprintChange } from "../hooks/use-sprint-membership";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";
import { ActionFeedback } from "@/features/identity/components/controls";
import { Select } from "@/core/ui/Select";
import { actionButton } from "@/core/ui/controls";
import { Button } from "@/core/ui/Button";
import { ReleasePlanner } from "./ReleasePlanner";
import { needsPlanningEstimate } from "./Estimate";

type Props = {
  accountId: string;
  workspace: WorkspaceSummary;
  productId: string;
  item: Draft;
  tree: TreeSnapshot;
};

function SprintPicker({
  plans,
  current,
  item,
  busy,
  change,
}: {
  plans: SprintPlan[];
  current?: SprintPlan;
  item: Draft;
  busy: boolean;
  change: (request: SprintChange) => void;
}) {
  const [selection, choose] = useState("");
  const destinations = plans.filter((plan) => plan.id !== current?.id);
  const selected = destinations.find((plan) => plan.id === selection);
  const blocked = needsPlanningEstimate(item);
  if (!destinations.length) return null;
  return (
    <>
      <Select
        label={current ? "Transfer to" : "Plan in sprint"}
        disabled={busy || blocked}
        value={selected?.id ?? ""}
        onValueChange={choose}
        options={[
          { value: "", label: "Choose a sprint" },
          ...destinations.map((plan) => ({ value: plan.id, label: plan.name })),
        ]}
      />
      {blocked && <p>Save an estimate before adding this PBI to a sprint.</p>}
      {current ? (
        <SprintMove
          item={item}
          source={current}
          destination={selected}
          busy={busy}
          change={change}
        />
      ) : (
        <Button
          className={actionButton({ tone: "secondary" })}
          disabled={busy || blocked || !selected}
          onClick={() => {
            if (selected) change({ id: item.id, sprint: selected.id, included: true });
          }}
        >
          Add to sprint
        </Button>
      )}
    </>
  );
}

function SprintAssignment({ accountId, workspace, productId, item, tree }: Props) {
  const plans = tree.sprints ?? [];
  const current = plans.find((plan) => plan.pbi_ids.includes(item.id));
  const membership = useSprintMembership(accountId, workspace.id, productId);
  const action = useIdentityAction();
  const busy = membership.busy || action.busy;
  function change(request: SprintChange) {
    void action.run(async () => {
      await membership.run(request);
    }, "Could not change the sprint. Review the saved plan before retrying.");
  }
  if (current?.state === "closed") return <p>{current.name} · Closed</p>;
  if (!plans.length) return <p>Create a sprint first to schedule this PBI.</p>;
  return (
    <section aria-label="Sprint assignment" className="space-y-3 border-t border-divider py-4">
      <SprintPicker
        key={current?.id ?? "unassigned"}
        plans={plans.filter((plan) => plan.state !== "closed")}
        current={current}
        item={item}
        busy={busy}
        change={change}
      />
      {current && (
        <Button
          className={actionButton({ tone: "secondary" })}
          disabled={busy}
          onClick={() => {
            if (window.confirm("Remove " + item.name + " from " + current.name + "?"))
              change({ id: item.id, sprint: current.id, included: false });
          }}
        >
          Remove from {current.name}
        </Button>
      )}
      {action.feedback && <ActionFeedback feedback={action.feedback} />}
    </section>
  );
}

export function InspectorPlanning(props: Props) {
  const { accountId, workspace, productId, tree, item } = props;
  if (workspace.role === "viewer") return null;
  return (
    <details className="text-sm">
      <summary className="cursor-pointer font-semibold text-link">Edit planning</summary>
      {tree.releases.some((r) => r.id === item.release_id && r.accepted) ? (
        <p>Release scope locked</p>
      ) : (
        <ReleasePlanner
          accountId={accountId}
          workspaceId={workspace.id}
          productId={productId}
          current={{ id: item.id, release: item.release_id }}
          releases={tree.releases.filter((r) => !r.accepted)}
          editable
        />
      )}
      <SprintAssignment {...props} />
    </details>
  );
}

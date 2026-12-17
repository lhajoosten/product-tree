import { useState } from "react";
import type { SprintPlan, Draft, TreeSnapshot, WorkspaceSummary } from "@/api/generated/types.gen";
import { useSprintMembership } from "../hooks/use-sprint-membership";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";
import { ActionFeedback } from "@/features/identity/components/controls";
import { Select } from "@/core/ui/Select";
import { actionButton } from "@/core/ui/controls";
import { Button } from "@/core/ui/Button";
import { ReleasePlanner } from "./ReleasePlanner";
import { Estimate, needsPlanningEstimate } from "./Estimate";

type Props = {
  accountId: string;
  workspace: WorkspaceSummary;
  productId: string;
  item: Draft;
  tree: TreeSnapshot;
};

function SprintPicker({
  plans,
  assigned,
  selected,
  choose,
  disabled,
  blocked,
}: {
  plans: SprintPlan[];
  assigned: boolean;
  selected?: SprintPlan;
  choose: (id: string) => void;
  disabled: boolean;
  blocked: boolean;
}) {
  return (
    <>
      {" "}
      {!assigned && (
        <Select
          label="Plan in sprint"
          disabled={disabled}
          value={selected?.id ?? ""}
          onValueChange={choose}
          options={[
            { value: "", label: "Choose a sprint" },
            ...plans.map((plan) => ({ value: plan.id, label: plan.name })),
          ]}
        />
      )}
      {blocked && <p>Save an estimate before adding this PBI to a sprint.</p>}
    </>
  );
}
function SprintAssignment({ accountId, workspace, productId, item, tree }: Props) {
  const plans = tree.sprints ?? [];
  const current = plans.find((plan) => plan.pbi_ids.includes(item.id));
  const [selection, choose] = useState("");
  const selected = plans.find((plan) => plan.id === selection);
  const membership = useSprintMembership(accountId, workspace.id, productId);
  const action = useIdentityAction();
  const blocked = !current && needsPlanningEstimate(item);
  const busy = membership.busy || action.busy;
  const plan = current ?? selected;
  const disabled = busy || blocked || !plan;
  function change() {
    if (disabled) return;
    if (current && !window.confirm("Remove " + item.name + " from " + plan.name + "?")) return;
    void action.run(async () => {
      await membership.run({ id: item.id, sprint: plan.id, included: !current });
      choose("");
    }, "Could not change the sprint. Review the saved plan before retrying.");
  }
  if (!plans.length) return <p>Create a sprint first to schedule this PBI.</p>;
  return (
    <section aria-label="Sprint assignment" className="space-y-3 border-t border-divider py-4">
      <SprintPicker
        plans={plans}
        assigned={Boolean(current)}
        selected={selected}
        choose={choose}
        disabled={busy || blocked}
        blocked={blocked}
      />
      <Button
        className={actionButton({ tone: "secondary" })}
        loading={action.busy}
        disabled={disabled}
        onClick={change}
      >
        {current ? "Remove from " + current.name : "Add to sprint"}
      </Button>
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
      <ReleasePlanner
        accountId={accountId}
        workspaceId={workspace.id}
        productId={productId}
        current={{ id: item.id, release: item.release_id }}
        releases={tree.releases}
        editable
      />
      <Estimate accountId={accountId} workspace={workspace} productId={productId} item={item} />
      <SprintAssignment {...props} />
    </details>
  );
}

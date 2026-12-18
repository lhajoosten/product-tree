import { useState } from "react";
import { TransferConfirmation } from "./SprintMove";
import { Select } from "@/core/ui/Select";
import type { Draft, SprintPlan, TreeSnapshot, ReleaseAssignment } from "@/api/generated/types.gen";
import type { SprintChange } from "../hooks/use-sprint-membership";
import { needsPlanningEstimate } from "./Estimate";
import { WorkStatus } from "./WorkStatus";

type Planning = {
  release: (id: string, body: ReleaseAssignment) => void;
  sprint: (change: SprintChange) => void;
};
type Props = {
  item: Draft;
  tree: TreeSnapshot;
  current?: SprintPlan;
  busy: boolean;
  edit?: Planning;
};

function changeSprint(
  item: Draft,
  current: SprintPlan | undefined,
  target: SprintPlan | undefined,
  save: Planning["sprint"],
  transfer: (destination: SprintPlan) => void,
) {
  const id = item.id;
  if (current && target) {
    transfer(target);
  } else if (current) {
    if (window.confirm("Remove " + item.name + " from " + current.name + "?"))
      save({ id, sprint: current.id, included: false });
  } else if (target && window.confirm("Add " + item.name + " to " + target.name + "?")) {
    save({ id, sprint: target.id, included: true });
  }
}

function ReleaseCell({ item, tree, busy, edit }: Props) {
  const release = tree.releases.find((r) => r.id === item.release_id);
  return (
    <div className="col-start-2 min-w-0 text-sm @min-[41rem]:col-auto">
      {edit && !release?.accepted && tree.releases.some((r) => !r.accepted) ? (
        <Select
          variant="compact"
          label={"Release for " + item.name}
          value={item.release_id ?? ""}
          options={[
            { value: "", label: "No release" },
            ...tree.releases
              .filter((r) => !r.accepted)
              .map((r) => ({ value: r.id, label: r.name })),
          ]}
          disabled={busy}
          onValueChange={(value) => {
            const target = tree.releases.find((r) => r.id === value);
            if (
              window.confirm("Assign " + item.name + " to " + (target?.name ?? "No release") + "?")
            )
              edit.release(item.id, {
                expected_release_id: item.release_id,
                release_id: value || null,
              });
          }}
        />
      ) : (
        (release?.name ?? "No release")
      )}
    </div>
  );
}

function sprintOptions(plans: SprintPlan[], blocked: boolean, current?: SprintPlan) {
  return plans.map((plan) => ({
    value: plan.id,
    label: plan.name,
    disabled: blocked && plan.id !== current?.id,
  }));
}

function SprintCell(props: Props) {
  const { tree, current, edit } = props;
  const plans = tree.sprints?.filter((plan) => plan.state !== "closed") ?? [];
  return (
    <div className="col-start-3 min-w-0 text-sm @min-[41rem]:col-auto">
      {edit && current?.state !== "closed" && plans.length > 0 ? (
        <SprintPicker {...props} plans={plans} edit={edit} />
      ) : (
        (current?.name ?? "No sprint")
      )}
    </div>
  );
}

function SprintPicker({
  item,
  plans,
  current,
  busy,
  edit,
}: Props & { plans: SprintPlan[]; edit: Planning }) {
  const [target, setTarget] = useState<SprintPlan>();
  const blocked = needsPlanningEstimate(item);
  return (
    <>
      {" "}
      <Select
        variant="compact"
        label={"Sprint for " + item.name}
        value={current?.id ?? ""}
        options={[{ value: "", label: "No sprint" }, ...sprintOptions(plans, blocked, current)]}
        disabled={busy || (blocked && !current)}
        onValueChange={(value) =>
          changeSprint(
            item,
            current,
            plans.find((plan) => plan.id === value),
            edit.sprint,
            setTarget,
          )
        }
      />
      {current && target && (
        <TransferConfirmation
          item={item}
          transfer={{ source: current, destination: target }}
          change={edit.sprint}
          close={() => setTarget(undefined)}
          busy={busy}
        />
      )}
      {blocked && <p className="text-xs text-warning">Open PBI to estimate first.</p>}
    </>
  );
}

export function BacklogAssignments(props: Props) {
  return (
    <>
      <div className="col-start-2 text-sm @min-[41rem]:col-auto">
        <WorkStatus stage={props.item.stage ?? "draft"} />
      </div>
      <ReleaseCell {...props} />
      <SprintCell key={props.current?.id ?? "unassigned"} {...props} />
    </>
  );
}

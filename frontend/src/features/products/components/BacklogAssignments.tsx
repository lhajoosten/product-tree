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
) {
  const id = item.id;
  if (current && target) {
    if (window.confirm("Move " + item.name + " from " + current.name + " to " + target.name + "?"))
      save({ id, sprint: target.id, source: current.id });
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
    <div className="col-start-2 min-w-0 text-sm @min-[46rem]:col-auto">
      {edit && tree.releases.length > 0 ? (
        <Select
          variant="compact"
          label={"Release for " + item.name}
          value={item.release_id ?? ""}
          options={[
            { value: "", label: "No release" },
            ...tree.releases.map((r) => ({ value: r.id, label: r.name })),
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

function SprintCell({ item, tree, current, busy, edit }: Props) {
  const blocked = needsPlanningEstimate(item);
  const plans = tree.sprints ?? [];
  return (
    <div className="col-start-3 min-w-0 text-sm @min-[46rem]:col-auto">
      {edit && plans.length > 0 ? (
        <>
          <Select
            variant="compact"
            label={"Sprint for " + item.name}
            value={current?.id ?? ""}
            options={[
              { value: "", label: "No sprint" },
              ...plans.map((plan) => ({
                value: plan.id,
                label: plan.name,
                disabled: blocked && plan.id !== current?.id,
              })),
            ]}
            disabled={busy || (blocked && !current)}
            onValueChange={(value) =>
              changeSprint(
                item,
                current,
                plans.find((plan) => plan.id === value),
                edit.sprint,
              )
            }
          />
          {blocked && <p className="text-xs text-warning">Open PBI to estimate first.</p>}
        </>
      ) : (
        (current?.name ?? "No sprint")
      )}
    </div>
  );
}

export function BacklogAssignments(props: Props) {
  return (
    <>
      <div className="col-start-2 text-sm @min-[46rem]:col-auto">
        <WorkStatus stage={props.item.stage ?? "draft"} />
      </div>
      <ReleaseCell {...props} />
      <SprintCell {...props} />
    </>
  );
}

import { Button } from "../../../core/components/Button";
import { estimateLabel } from "./Estimate";
import { useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { PageHeading } from "../../../core/components/PageHeading";
import type {
  Draft,
  SprintPlan,
  TreeSnapshot,
  WorkspaceSummary,
} from "../../../api/generated/types.gen";
import { skipped } from "../../../core/query/query";
import { useSprintCreation } from "../hooks/use-sprint-creation";
import { useSprintMembership } from "../hooks/use-sprint-membership";
import { Select } from "../../../core/components/Select";
import { useIdentityAction } from "../../identity/hooks/use-identity-action";
import { AccessFeedback, ActionFeedback } from "../../identity/components/controls";
import { buttonClass, inputClass, secondaryClass } from "../../identity/lib/forms";
import { backlogItems, type Branch } from "../lib/hierarchy";
import { PbiList } from "./PbiList";

type Props = {
  accountId: string;
  workspace: WorkspaceSummary;
  productId: string;
  tree: TreeSnapshot;
  scope: Branch | undefined;
};

type PickerProps = {
  plans: SprintPlan[];
  selected?: SprintPlan;
  choose: (id: string) => Promise<void>;
  start?: () => void;
};

function NewSprint({
  accountId,
  workspace,
  productId,
  choose,
  cancel,
}: Pick<Props, "accountId" | "workspace" | "productId"> &
  Pick<PickerProps, "choose"> & { cancel?: () => void }) {
  const action = useIdentityAction();
  const router = useRouter();
  const mutation = useSprintCreation(accountId, workspace.id, productId);
  const [name, setName] = useState("");
  return (
    <>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void action.run(async () => {
            const href = router.state.location.href;
            const plan = await mutation.run(name);
            if (
              plan === skipped ||
              href !== router.state.location.href ||
              router.state.matches.some((match) => match.status === "error")
            )
              return;
            await choose(plan.id);
          }, "Could not create the sprint. Review the saved plans before retrying.");
        }}
      >
        <label className="min-w-0 flex-auto text-sm font-medium">
          Sprint name
          <input
            className={inputClass + " mt-2 block w-full"}
            maxLength={120}
            required
            value={name}
            onChange={(event) => setName(event.target.value)}
            disabled={action.busy || mutation.busy}
          />
        </label>
        <Button
          loading={action.busy}
          className={buttonClass}
          disabled={mutation.busy || !name.trim()}
        >
          Create sprint
        </Button>
        {cancel && (
          <button
            type="button"
            className={secondaryClass}
            disabled={action.busy || mutation.busy}
            onClick={cancel}
          >
            Cancel
          </button>
        )}
      </form>
      {action.feedback && <ActionFeedback feedback={action.feedback} />}
    </>
  );
}

function PlanPicker({ plans, selected, choose, start }: PickerProps) {
  if (!plans.length) return <p>No sprints yet.</p>;
  const options = plans.map((plan) => ({ value: plan.id, label: plan.name }));
  if (!selected) options.unshift({ value: "", label: "Choose a sprint" });
  return (
    <div className="flex flex-wrap items-end gap-3">
      <Select
        label="Selected sprint"
        value={selected?.id ?? ""}
        options={options}
        onValueChange={(id) => void choose(id)}
      />
      {start && (
        <button className={secondaryClass} onClick={start}>
          New sprint
        </button>
      )}
    </div>
  );
}

function Membership({
  item,
  plan,
  current,
  busy,
  loading,
  change,
}: {
  item: Draft;
  plan: SprintPlan;
  current?: SprintPlan;
  busy: boolean;
  loading: boolean;
  change: (id: string, included: boolean) => void;
}) {
  if (current && current.id !== plan.id)
    return (
      <span className="col-start-3 row-span-2 row-start-1 max-w-24 text-xs text-slate-600 sm:max-w-44">
        In {current.name}
      </span>
    );
  const blocked = !current && item.estimate_rule === "before_planning" && !item.estimate_minutes;
  return (
    <div className="col-start-3 row-start-1 row-span-2 max-w-32 space-y-1 text-right text-xs text-slate-600 sm:max-w-52">
      <p>{estimateLabel(item)}</p>
      {blocked && <p className="font-medium text-amber-900">Open the PBI to add an estimate.</p>}
      {item.estimate_minutes && <p>{item.estimate_minutes} min</p>}
      <Button
        loading={loading}
        className={secondaryClass}
        aria-label={
          (current ? "Remove " : "Add ") + item.name + (current ? " from " : " to ") + plan.name
        }
        disabled={busy || blocked}
        onClick={() => change(item.id, !current)}
      >
        {current ? "Remove" : "Add"}
      </Button>
    </div>
  );
}

function SprintItems({
  accountId,
  tree,
  scope,
  workspace,
  productId,
  plan,
}: Props & { scope: Branch; plan: SprintPlan }) {
  const mutation = useSprintMembership(accountId, workspace.id, productId);
  const action = useIdentityAction();
  const [planning, setPlanning] = useState(false);
  const editable = workspace.role !== "viewer";
  const showBacklog = editable && planning;
  const members = useMemo(() => {
    const map = new Map<string, SprintPlan>();
    for (const sprint of tree.sprints ?? []) for (const id of sprint.pbi_ids) map.set(id, sprint);
    return map;
  }, [tree.sprints]);
  const backlog = useMemo(() => backlogItems(tree, scope), [scope, tree]);
  const planned = backlog.filter((item) => members.get(item.id)?.id === plan.id);
  function change(id: string, included: boolean) {
    void action.run(
      async () => {
        await mutation.run({ id, sprint: plan.id, included });
      },
      "Could not update this sprint. Review the saved plan before retrying.",
      { target: id },
    );
  }
  return (
    <div className="mt-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-semibold">{scope.name}</h2>
          <p className="text-sm text-slate-600">
            {planned.length} of {backlog.length} {backlog.length === 1 ? "PBI" : "PBIs"} in this
            sprint
          </p>
        </div>
        {editable && (
          <button
            className={buttonClass}
            disabled={action.busy || mutation.busy}
            onClick={() => setPlanning(!planning)}
          >
            {showBacklog ? "View sprint" : "Plan from backlog"}
          </button>
        )}
      </div>
      {action.feedback && <ActionFeedback feedback={action.feedback} />}
      <PbiList
        key={showBacklog ? "planning" : "planned"}
        tree={tree}
        scope={scope}
        busy={action.busy || mutation.busy}
        items={showBacklog ? backlog : planned}
        label={showBacklog ? "Sprint backlog candidates" : "Sprint PBIs"}
        empty={showBacklog ? "No PBIs in this selection." : "No sprint PBIs in this selection."}
        renderActions={(item) =>
          editable && (
            <Membership
              item={item}
              plan={plan}
              current={members.get(item.id)}
              busy={action.busy || mutation.busy}
              loading={action.pending === item.id}
              change={change}
            />
          )
        }
      />
    </div>
  );
}

export function Sprint(props: Props) {
  const { tree, workspace, productId, scope } = props;
  const { sprint } = useSearch({ from: "/workspaces/$workspaceId_/products/$productId" });
  const navigate = useNavigate({ from: "/workspaces/$workspaceId/products/$productId" });
  const plans = tree.sprints ?? [];
  const selected = sprint ? plans.find((p) => p.id === sprint) : plans[0];
  // Pin the default plan so another planner creating an earlier name cannot switch it.
  const selectedId = selected?.id;
  useEffect(() => {
    if (!sprint && selectedId)
      void navigate({
        search: { view: "sprint", sprint: selectedId },
        hash: true,
        replace: true,
        resetScroll: false,
      });
  }, [navigate, sprint, selectedId]);
  const [adding, setAdding] = useState(false);
  const editable = workspace.role !== "viewer";
  const creating = editable && (adding || !plans.length);
  async function choose(id: string) {
    await navigate({ search: { view: "sprint", sprint: id }, hash: true, resetScroll: false });
    setAdding(false);
  }
  return (
    <div className="mt-6 max-w-4xl">
      <PageHeading focus>Sprint</PageHeading>
      <AccessFeedback />
      <div className="mt-5 max-w-lg">
        {creating ? (
          <NewSprint
            accountId={props.accountId}
            workspace={workspace}
            productId={productId}
            choose={choose}
            cancel={plans.length ? () => setAdding(false) : undefined}
          />
        ) : (
          <PlanPicker
            plans={plans}
            selected={selected}
            choose={choose}
            start={editable ? () => setAdding(true) : undefined}
          />
        )}
      </div>
      {!creating && scope && selected && (
        <SprintItems key={selected.id} {...props} scope={scope} plan={selected} />
      )}
    </div>
  );
}

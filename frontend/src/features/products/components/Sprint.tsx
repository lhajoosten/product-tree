import { productBody } from "@/core/ui/product-layout";
import { actionButton } from "@/core/ui/controls";
import { useAppForm, useStore } from "@/core/form/use-app-form";
import { FormTextField } from "@/core/form/fields";
import { Button } from "@/core/ui/Button";
import { SprintBoard } from "./SprintBoard";
import { estimateLabel } from "./Estimate";
import { useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { PageHeading } from "@/core/components/PageHeading";
import type { Draft, SprintPlan, TreeSnapshot, WorkspaceSummary } from "@/api/generated/types.gen";
import { skipped } from "@/core/query/query";
import { useSprintCreation } from "@/features/products/hooks/use-sprint-creation";
import { useSprintMembership } from "@/features/products/hooks/use-sprint-membership";
import { Select } from "@/core/ui/Select";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";
import { AccessFeedback, ActionFeedback } from "@/features/identity/components/controls";
import { backlogItems, type Branch } from "@/features/products/lib/hierarchy";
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
  const form = useAppForm({
    defaultValues: { name: "" },
    onSubmit: ({ value: { name } }) => {
      return action.run(async () => {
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
    },
  });
  const name = useStore(form.store, (state) => state.values.name);
  return (
    <>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void form.handleSubmit();
        }}
      >
        <form.Field name="name">
          {(field) => (
            <FormTextField
              field={field}
              label="Sprint name"
              maxLength={120}
              required
              disabled={action.busy || mutation.busy}
            />
          )}
        </form.Field>
        <Button
          loading={action.busy}
          className={actionButton()}
          disabled={mutation.busy || !name.trim()}
        >
          Create sprint
        </Button>
        {cancel && (
          <button
            type="button"
            className={actionButton({ tone: "secondary" })}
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
        <button className={actionButton({ tone: "secondary" })} onClick={start}>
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
      <span className="col-start-3 row-span-2 row-start-1 max-w-24 text-xs text-muted sm:max-w-44">
        In {current.name}
      </span>
    );
  const blocked = !current && item.estimate_rule === "before_planning" && !item.estimate_minutes;
  return (
    <div className="col-start-3 row-start-1 row-span-2 max-w-32 space-y-1 text-right text-xs text-muted sm:max-w-52">
      <p>{estimateLabel(item)}</p>
      {blocked && <p className="font-medium text-warning">Open the PBI to add an estimate.</p>}
      {item.estimate_minutes && <p>{item.estimate_minutes} min</p>}
      <Button
        loading={loading}
        className={actionButton({ tone: "secondary" })}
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

function sprintMemberships(plans: TreeSnapshot["sprints"]) {
  const members = new Map<string, SprintPlan>();
  for (const plan of plans ?? []) for (const id of plan.pbi_ids) members.set(id, plan);
  return members;
}

function BoardToggle({
  visible,
  board,
  toggle,
}: {
  visible: boolean;
  board: boolean;
  toggle: () => void;
}) {
  if (!visible) return null;
  return (
    <button className={actionButton({ tone: "secondary" })} aria-pressed={board} onClick={toggle}>
      {board ? "Sprint list" : "Work board"}
    </button>
  );
}

function SprintList({
  context,
  tree,
  scope,
  busy,
  backlog,
  planned,
  editable,
  showBacklog,
  plan,
  members,
  pending,
  change,
}: {
  tree: TreeSnapshot;
  context: { accountId: string; workspaceId: string; productId: string };
  scope: Branch;
  busy: boolean;
  backlog: Draft[];
  planned: Draft[];
  editable: boolean;
  showBacklog: boolean;
  plan: SprintPlan;
  members: Map<string, SprintPlan>;
  pending?: string;
  change: (id: string, included: boolean) => void;
}) {
  return (
    <PbiList
      context={context}
      key={showBacklog ? "planning" : "planned"}
      tree={tree}
      scope={scope}
      busy={busy}
      items={showBacklog ? backlog : planned}
      label={showBacklog ? "Sprint backlog candidates" : "Sprint PBIs"}
      empty={showBacklog ? "No PBIs in this selection." : "No sprint PBIs in this selection."}
      renderActions={(item) =>
        editable && (
          <Membership
            item={item}
            plan={plan}
            current={members.get(item.id)}
            busy={busy}
            loading={pending === item.id}
            change={change}
          />
        )
      }
    />
  );
}

function SprintScope({
  name,
  planned,
  available,
  total,
  planning,
}: {
  name: string;
  planned: number;
  available: number;
  total: number;
  planning: boolean;
}) {
  return (
    <div>
      <h2 className="font-semibold">{name}</h2>
      <p className="text-sm text-muted">
        {planned} of {available} {available === 1 ? "PBI" : "PBIs"} in this sprint
      </p>
      {!planning && !planned && total > 0 && (
        <p className="mt-1 text-sm text-muted">
          {total} sprint {total === 1 ? "PBI" : "PBIs"} outside this selection.
        </p>
      )}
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
  const { board = false, planning = false } = useSearch({
    from: "/workspaces/$workspaceId_/products/$productId",
  });
  const navigate = useNavigate({ from: "/workspaces/$workspaceId/products/$productId" });
  function mode(settings: { board?: boolean; planning?: boolean }) {
    void navigate({
      search: (previous) => ({ ...previous, ...settings }),
      hash: true,
      resetScroll: false,
    });
  }
  const editable = workspace.role !== "viewer";
  const showBacklog = editable && planning;
  const members = useMemo(() => sprintMemberships(tree.sprints), [tree.sprints]);
  const backlog = useMemo(() => backlogItems(tree, scope), [scope, tree]);
  const planned = backlog.filter((item) => members.get(item.id)?.id === plan.id);
  const busy = action.busy || mutation.busy;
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
        <SprintScope
          name={scope.name}
          planned={planned.length}
          available={backlog.length}
          total={plan.pbi_ids.length}
          planning={showBacklog}
        />
        <BoardToggle
          visible={!showBacklog}
          board={board}
          toggle={() => mode({ board: !board || undefined })}
        />
        {editable && (
          <button
            className={actionButton()}
            disabled={busy}
            onClick={() => mode({ planning: !planning || undefined })}
          >
            {showBacklog ? "View sprint" : "Plan from backlog"}
          </button>
        )}
      </div>
      {action.feedback && <ActionFeedback feedback={action.feedback} />}
      {board && !showBacklog ? (
        <SprintBoard
          items={planned}
          accountId={accountId}
          tree={tree}
          workspaceId={workspace.id}
          productId={productId}
        />
      ) : (
        <SprintList
          context={{ workspaceId: workspace.id, accountId, productId }}
          tree={tree}
          scope={scope}
          busy={busy}
          backlog={backlog}
          planned={planned}
          editable={editable}
          showBacklog={showBacklog}
          plan={plan}
          members={members}
          pending={action.pending}
          change={change}
        />
      )}
    </div>
  );
}

function SprintHeading({ requested, selected }: { requested?: string; selected?: SprintPlan }) {
  return (
    <>
      <PageHeading focus>Sprint</PageHeading>
      {requested && !selected && (
        <output>This sprint is unavailable. Choose another sprint or open Backlog.</output>
      )}
      <AccessFeedback />
    </>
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
        search: (previous) => ({ ...previous, view: "sprint", sprint: selectedId }),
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
    <div data-product-body className={productBody({ list: true })}>
      <SprintHeading requested={sprint} selected={selected} />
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

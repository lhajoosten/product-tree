import { SelectionNotice } from "./SelectionNotice";
import { NewWorkButton } from "./NewWorkButton";
import { useSprintSelection } from "../hooks/use-sprint-selection";
import { productBody, productHeading } from "@/core/ui/product-layout";
import { actionButton } from "@/core/ui/controls";
import { useAppForm, useStore } from "@/core/form/use-app-form";
import { FormTextField } from "@/core/form/fields";
import { Button } from "@/core/ui/Button";
import { List } from "@/core/icons";
import { SprintHistory } from "./SprintClosure";
import { SprintDetails } from "./SprintDetails";
import { SprintProgress } from "./SprintProgress";
import { SprintBoard } from "./SprintBoard";
import { estimateLabel, needsPlanningEstimate } from "./Estimate";
import { useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { useMemo, useState, useRef } from "react";
import { PageHeading } from "@/core/components/PageHeading";
import type { Draft, SprintPlan, TreeSnapshot, WorkspaceSummary } from "@/api/generated/types.gen";
import { skipped } from "@/core/query/query";
import { useSprintCreation } from "@/features/products/hooks/use-sprint-creation";
import { SprintMove } from "./SprintMove";
import {
  useSprintMembership,
  type SprintChange,
} from "@/features/products/hooks/use-sprint-membership";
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

function PlanPicker({ plans, selected, choose }: PickerProps) {
  if (!plans.length) return <p>No sprints yet.</p>;
  const options = plans.map((plan) => ({
    value: plan.id,
    label:
      plan.name +
      " · " +
      (plan.state === "active" ? "Active" : plan.state === "closed" ? "Closed" : "Planned"),
  }));
  if (!selected) options.unshift({ value: "", label: "Choose a sprint" });
  return (
    <Select
      variant="picker"
      label="Selected sprint"
      value={selected?.id ?? ""}
      options={options}
      onValueChange={(id) => void choose(id)}
    />
  );
}

function PlanningEstimate({ item }: { item: Draft }) {
  return <p>{item.estimate_minutes ? item.estimate_minutes + " min" : estimateLabel(item)}</p>;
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
  change: (request: SprintChange) => void;
}) {
  if (current && current.id !== plan.id)
    return (
      <div className="col-start-3 row-span-2 row-start-1 max-w-32 space-y-1 text-right text-xs text-muted sm:max-w-52">
        <PlanningEstimate item={item} />
        {needsPlanningEstimate(item) && (
          <p className="text-warning">Add an estimate before moving.</p>
        )}
        <SprintMove
          showSource
          item={item}
          source={current}
          destination={plan}
          busy={busy}
          change={change}
        />
      </div>
    );
  const blocked = !current && needsPlanningEstimate(item);
  return (
    <div className="col-start-3 row-start-1 row-span-2 max-w-32 space-y-1 text-right text-xs text-muted sm:max-w-52">
      <PlanningEstimate item={item} />
      {blocked && <p className="font-medium text-warning">Open the PBI to add an estimate.</p>}
      <Button
        loading={loading}
        className={actionButton({ tone: "secondary" })}
        aria-label={
          (current ? "Remove " : "Add ") + item.name + (current ? " from " : " to ") + plan.name
        }
        disabled={busy || blocked}
        onClick={() => {
          const prompt = current
            ? "Remove " + item.name + " from " + plan.name + "?"
            : "Add " + item.name + " to " + plan.name + "?";
          if (window.confirm(prompt)) change({ id: item.id, sprint: plan.id, included: !current });
        }}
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

type Mode = "List" | "Planning" | "Board";
function SprintModes({
  editable,
  current,
  choose,
  busy,
}: {
  editable: boolean;
  current: Mode;
  choose: (mode: Mode) => void;
  busy: boolean;
}) {
  return (
    <nav aria-label="Sprint mode" className="flex items-center gap-1">
      <button
        aria-label="List"
        title="List"
        aria-pressed={current === "List"}
        className="rounded-lg p-2 text-muted hover:bg-hover aria-pressed:bg-badge"
        disabled={busy}
        onClick={() => choose("List")}
      >
        <List aria-hidden="true" size={16} />
      </button>
      <div className="flex rounded-lg border border-divider bg-inset p-1">
        {(["Board", "Planning"] as const).map((mode) =>
          mode === "Planning" && !editable ? null : (
            <button
              key={mode}
              disabled={busy}
              aria-pressed={mode === current}
              className="rounded-md px-3 py-1.5 text-sm font-medium text-muted hover:bg-hover aria-pressed:bg-raised aria-pressed:text-foreground aria-pressed:shadow-sm"
              onClick={() => choose(mode)}
            >
              {mode}
            </button>
          ),
        )}
      </div>
    </nav>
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
  change: (request: SprintChange) => void;
}) {
  return (
    <PbiList
      canEditDraft={editable}
      context={context}
      key={showBacklog ? plan.id : "planned"}
      tree={tree}
      scope={scope}
      busy={busy}
      items={
        showBacklog
          ? [
              ...planned,
              ...backlog.filter(
                (item) =>
                  members.get(item.id)?.id !== plan.id && members.get(item.id)?.state !== "closed",
              ),
            ]
          : planned
      }
      includedCount={showBacklog ? planned.length : undefined}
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

function Commitment({ tree, plan }: { tree: TreeSnapshot; plan: SprintPlan }) {
  const included = new Set(plan.pbi_ids);
  const full = tree.pbis.filter((item) => included.has(item.id));
  const total = full.reduce((sum, item) => sum + (item.estimate_minutes ?? 0), 0);
  const missing = full.filter((item) => !item.estimate_minutes).length;
  const capacity = plan.capacity_minutes;
  return (
    <output
      aria-label="Sprint commitment"
      className="block mt-4 rounded-xl border border-divider bg-raised p-4 text-sm"
    >
      <span className="flex flex-wrap justify-between gap-2">
        <strong>
          Full sprint · {total} min planned {capacity ? "of " + capacity : "· No capacity set"}
        </strong>
        <span>
          {capacity && (
            <span
              data-over={total > capacity}
              className="text-action data-[over=true]:font-semibold data-[over=true]:text-warning"
            >
              {Math.abs(capacity - total)} min {total > capacity ? "over capacity" : "remaining"}{" "}
              ·{" "}
            </span>
          )}
          {missing} missing {missing === 1 ? "estimate" : "estimates"}
        </span>
      </span>
      {capacity && (
        <span aria-hidden className="block mt-3 h-1.5 overflow-hidden rounded-full bg-inset">
          <span
            data-over={total > capacity}
            className="block h-full bg-action data-[over=true]:bg-warning"
            style={{ width: Math.min((total / capacity) * 100, 100) + "%" }}
          />
        </span>
      )}
    </output>
  );
}
function selectedMode(planning: boolean, board: boolean): Mode {
  if (planning) return "Planning";
  return board ? "Board" : "List";
}

function SprintItems({
  accountId,
  tree,
  scope,
  workspace,
  productId,
  plan,
  choose,
}: Props & { scope: Branch; plan: SprintPlan; choose: PickerProps["choose"] }) {
  const mutation = useSprintMembership(accountId, workspace.id, productId);
  const action = useIdentityAction();
  const { board = true, planning = false } = useSearch({
    from: "/workspaces/$workspaceId_/products/$productId",
  });
  const navigate = useNavigate({ from: "/workspaces/$workspaceId/products/$productId" });
  function mode(value: Mode) {
    const settings = {
      board: value !== "List",
      planning: value === "Planning" || undefined,
    };
    void navigate({
      search: (previous) => ({ ...previous, ...settings }),
      hash: true,
      resetScroll: false,
    });
  }
  const editable = workspace.role !== "viewer";
  const showBacklog = editable && planning;
  const current = selectedMode(showBacklog, board);
  const members = useMemo(() => sprintMemberships(tree.sprints), [tree.sprints]);
  const backlog = useMemo(() => backlogItems(tree, scope), [scope, tree]);
  const planned = backlog.filter((item) => members.get(item.id)?.id === plan.id);
  const busy = action.busy || mutation.busy;
  const region = useRef<HTMLDivElement>(null);
  function change(request: SprintChange) {
    void action
      .run(
        async () => {
          await mutation.run(request);
        },
        "Could not update this sprint. Review the saved plan before retrying.",
        { target: request.id },
      )
      .then(() =>
        requestAnimationFrame(() => {
          if (document.activeElement !== document.body) return;
          const container = region.current;
          const target =
            container?.querySelector<HTMLElement>(
              '[data-row-id="' + CSS.escape(request.id) + '"]',
            ) ?? container?.querySelector<HTMLInputElement>("input[type=search]");
          target?.focus();
        }),
      );
  }
  return (
    <div className="mt-5" ref={region}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PlanPicker plans={tree.sprints ?? []} selected={plan} choose={choose} />
        <SprintModes editable={editable} current={current} choose={mode} busy={busy} />
      </div>
      <SelectionNotice
        tree={tree}
        kind="sprint"
        scoped={backlog}
        plan={plan}
        planning={showBacklog}
        choose={choose}
      />
      <SprintProgress planned={planned} plan={plan} outside={plan.pbi_ids.length - planned.length}>
        <SprintDetails
          plan={plan}
          workspace={workspace}
          accountId={accountId}
          productId={productId}
          tree={tree}
          active={tree.sprints?.find((s) => s.state === "active")}
        />
      </SprintProgress>
      {showBacklog && <Commitment tree={tree} plan={plan} />}
      {current !== "Board" && (
        <p className="mt-3 text-sm text-muted">
          {planned.length} of {backlog.length} {backlog.length === 1 ? "PBI" : "PBIs"} in this
          sprint
        </p>
      )}
      {action.feedback && <ActionFeedback feedback={action.feedback} />}
      {current === "Board" ? (
        <SprintBoard
          workspace={workspace}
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

function SprintHeading({
  requested,
  selected,
  start,
}: {
  requested?: string;
  selected?: SprintPlan;
  start?: () => void;
}) {
  return (
    <>
      <div className={productHeading()}>
        <PageHeading focus>Sprints</PageHeading>
        {start && <NewWorkButton label="New sprint" onClick={start} />}
      </div>
      {requested && !selected && (
        <output>This sprint is unavailable. Choose another sprint or open Backlog.</output>
      )}
      <AccessFeedback />
    </>
  );
}

export function Sprint(props: Props) {
  const { tree, workspace, productId, scope } = props;
  const [adding, setAdding] = useState(false);
  const { sprint, selected, plans, choose } = useSprintSelection(tree, () => setAdding(false));
  const editable = workspace.role !== "viewer";
  const creating = editable && (adding || !plans.length);
  return (
    <div data-product-body className={productBody()}>
      <SprintHeading
        requested={sprint}
        selected={selected}
        start={editable && !creating ? () => setAdding(true) : undefined}
      />
      {!selected && (
        <SelectionNotice
          tree={tree}
          kind="sprint"
          scoped={backlogItems(tree, scope)}
          planning={false}
          choose={choose}
        />
      )}
      <div className="max-w-lg">
        {creating ? (
          <div className="mt-5">
            <NewSprint
              accountId={props.accountId}
              workspace={workspace}
              productId={productId}
              choose={choose}
              cancel={plans.length ? () => setAdding(false) : undefined}
            />
          </div>
        ) : !scope || !selected ? (
          <div className="mt-5">
            <PlanPicker plans={plans} selected={selected} choose={choose} />
          </div>
        ) : null}
      </div>
      {!creating && scope && selected && (
        <SelectedSprint
          key={selected.id}
          {...props}
          scope={scope}
          plan={selected}
          choose={choose}
        />
      )}
    </div>
  );
}

function SelectedSprint(
  props: Props & { scope: Branch; plan: SprintPlan; choose: PickerProps["choose"] },
) {
  const { plan, tree, choose } = props;
  if (!plan.closure) return <SprintItems {...props} />;
  return (
    <>
      <div className="mt-5">
        <PlanPicker plans={tree.sprints ?? []} selected={plan} choose={choose} />
      </div>
      <SprintHistory plan={plan} closure={plan.closure} />
    </>
  );
}

import { Estimate, needsPlanningEstimate } from "./Estimate";
import { useSprintMembership } from "../hooks/use-sprint-membership";
import { createPortal } from "react-dom";
import { useContext, useEffect, useRef, useState, useId } from "react";
import { useNavigate } from "@tanstack/react-router";
import type { Item, TreeSnapshot, WorkspaceSummary } from "@/api/generated/types.gen";
import type { TreeChange } from "@/api/tree";
import { skipped } from "@/core/query/query";
import { Button } from "@/core/ui/Button";
import { Select } from "@/core/ui/Select";
import { actionButton, controlInput } from "@/core/ui/controls";
import { useAppForm, useStore } from "@/core/form/use-app-form";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";
import { ActionFeedback } from "@/features/identity/components/controls";
import { useSprintCreation } from "../hooks/use-sprint-creation";
import { useTreeChange } from "../hooks/use-tree-change";
import { Creation, type Request, type WorkKind } from "../lib/creation";
import { hierarchy, trail, type Branch } from "../lib/hierarchy";

type Props = {
  accountId: string;
  workspace: WorkspaceSummary;
  product: Item;
  tree: TreeSnapshot;
  current: Branch;
  request: Request;
  close: () => void;
  onCreated?: (item: Item) => void;
};
type Fields = { name: string; parent: string; release: string };
function change(kind: Exclude<WorkKind, "sprint">, { name, parent, release }: Fields): TreeChange {
  switch (kind) {
    case "pbi":
      return { kind, name, feature_id: parent, release_id: release || null };
    case "feature":
      return { kind, name, epic_id: parent, release_id: release || null };
    case "epic":
      return { kind, name, release_id: release || null };
    default:
      return { kind, name };
  }
}

function parentOf(kind: WorkKind) {
  if (kind === "pbi") return "feature";
  if (kind === "feature") return "epic";
  return undefined;
}

function defaults({ request, current, tree, product }: Props): Fields {
  const key = (request.key ?? current.key).replace(/^[^/]+/, "product");
  const path = trail(hierarchy(product, tree, true), key);
  return {
    name: "",
    parent: path.find((node) => node.kind === parentOf(request.kind))?.id ?? "",
    release:
      tree.releases.find((r) => !r.accepted && request.key?.split("/")[0] === r.id)?.id ?? "",
  };
}
export function parents(tree: TreeSnapshot, kind: "feature" | "epic") {
  const epics = new Map(tree.epics.map((e) => [e.id, e.name]));
  if (kind === "epic") return tree.epics.map((e) => ({ label: e.name, value: e.id }));
  return tree.features.map((f) => ({
    label: [epics.get(f.epic_id), f.name].join(" / "),
    value: f.id,
  }));
}
function Ownership({
  props,
  parent,
  set,
}: {
  props: Props;
  parent: string;
  set: (id: string) => void;
}) {
  const [adding, start] = useState(false);
  const kind = parentOf(props.request.kind);
  if (!kind) return null;
  return (
    <div className="space-y-2">
      <Select
        label={kind === "feature" ? "Feature" : "Epic"}
        required
        value={parent}
        onValueChange={set}
        options={[
          { label: "Choose " + (kind === "epic" ? "an epic" : "a feature"), value: "" },
          ...parents(props.tree, kind),
        ]}
      />
      <button type="button" className="font-medium text-link" onClick={() => start(true)}>
        + New {kind}
      </button>
      {adding &&
        createPortal(
          <CreateWork
            {...props}
            request={{ kind, key: props.request.key }}
            onCreated={(item) => {
              set(item.id);
              start(false);
            }}
            close={() => start(false)}
          />,
          document.body,
        )}
    </div>
  );
}
function Planning({
  tree,
  parent,
  release,
  set,
}: {
  tree: TreeSnapshot;
  parent: string;
  release: string;
  set: (id: string) => void;
}) {
  const feature = tree.features.find((f) => f.id === parent);
  return (
    <div className="space-y-2">
      <Select
        label="Release (optional)"
        value={release}
        onValueChange={set}
        options={[
          { label: "No release", value: "" },
          ...tree.releases
            .filter((r) => !r.accepted && feature?.release_ids.includes(r.id))
            .map((r) => ({ label: r.name, value: r.id })),
        ]}
      />
      <p className="text-muted">You can estimate and plan a sprint after saving.</p>
    </div>
  );
}

function PlanDraft({ props, id }: { props: Props; id: string }) {
  const { tree, workspace, accountId, product } = props;
  const draft = tree.pbis.find((p) => p.id === id);
  const membership = useSprintMembership(accountId, workspace.id, product.id);
  const action = useIdentityAction();
  const plans = tree.sprints?.filter((plan) => plan.state !== "closed") ?? [];
  const current = plans.find((plan) => plan.pbi_ids.includes(id));
  if (!draft) return <p>Refresh the backlog to review the saved PBI before planning.</p>;
  function assign(sprint: string) {
    if (!sprint) return;
    void action.run(async () => {
      await membership.run({ id, sprint, included: true });
    }, "Could not confirm the sprint assignment. Review the saved PBI.");
  }
  return (
    <div className="border-t border-divider">
      <Estimate accountId={accountId} workspace={workspace} productId={product.id} item={draft} />
      {plans.length > 0 && (
        <Select
          label="Add to sprint (optional)"
          value={current?.id ?? ""}
          options={[
            { label: "No sprint", value: "" },
            ...plans.map((plan) => ({ label: plan.name, value: plan.id })),
          ]}
          disabled={
            Boolean(current) || needsPlanningEstimate(draft) || membership.busy || action.busy
          }
          onValueChange={assign}
        />
      )}
      {action.feedback && <ActionFeedback feedback={action.feedback} />}
    </div>
  );
}
function Receipt({
  item,
  props,
  close,
  release,
}: {
  release: string;
  item: Item;
  props: Props;
  close: () => void;
}) {
  const kind = props.request.kind;

  const navigate = useNavigate({ from: "/workspaces/$workspaceId/products/$productId" });
  function reveal() {
    close();
    if (kind === "sprint")
      return void navigate({ search: { view: "sprint", sprint: item.id }, hash: "product" });
    const scope = props.request.key?.split("/")[0];
    if ((kind === "feature" || kind === "pbi") && scope && scope !== "product")
      return void navigate({
        search: {},
        hash: (release || "unscheduled") + "/" + kind + "/" + item.id,
      });
    return void navigate({
      search: kind === "release" ? { view: "releases" } : {},
      hash: kind === "release" ? item.id : "product/" + kind + "/" + item.id,
    });
  }
  return (
    <div className="space-y-4">
      <h2 className="text-xl font-semibold">Created {item.name}</h2>
      <p className="text-muted">Your current view and filters are unchanged.</p>
      {kind === "pbi" && <PlanDraft props={props} id={item.id} />}
      <div className="flex justify-end gap-3">
        <button onClick={reveal} className="text-link">
          Open {kind === "pbi" ? "PBI" : kind}
        </button>
        <button className={actionButton()} onClick={close}>
          Done
        </button>
      </div>
    </div>
  );
}

function Relationships({
  props,
  fields,
  setParent,
  setRelease,
}: {
  props: Props;
  fields: Fields;
  setParent: (value: string) => void;
  setRelease: (value: string) => void;
}) {
  const kind = props.request.kind;
  return (
    <>
      {" "}
      {fields.release && kind !== "pbi" && (
        <button type="button" className="text-link" onClick={() => setRelease("")}>
          {props.tree.releases.find((r) => r.id === fields.release)?.name} ×
        </button>
      )}
      <Ownership
        props={props}
        parent={fields.parent}
        set={(value) => {
          setParent(value);
          if (kind === "pbi") setRelease("");
        }}
      />
      {kind === "pbi" && (
        <Planning
          tree={props.tree}
          parent={fields.parent}
          release={fields.release}
          set={(value) => setRelease(value)}
        />
      )}
    </>
  );
}

export function CreationDialog(props: Omit<Props, "request" | "close" | "onCreated">) {
  const { request, close } = useContext(Creation);
  if (!request || props.workspace.role === "viewer") return null;
  return <CreateWork {...props} request={request} close={close} />;
}

export function CreateWork(props: Props) {
  const {
    accountId,
    workspace: { id: workspaceId },
    product,
    request: { kind },
    close,
    onCreated,
  } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  const action = useIdentityAction();
  const tree = useTreeChange(accountId, workspaceId, product.id);
  const sprint = useSprintCreation(accountId, workspaceId, product.id);
  const [saved, finish] = useState<Item>();
  const [initial] = useState(() => defaults(props));
  const form = useAppForm({
    defaultValues: initial,
    onSubmit: ({ value }) =>
      action.run(async () => {
        const item =
          kind === "sprint" ? await sprint.run(value.name) : await tree.run(change(kind, value));
        if (item === skipped) return;
        if (onCreated) {
          dialog.current?.close();
          onCreated(item);
        } else finish(item);
      }, "Check the product before retrying. Your changes may have been saved."),
  });
  const fields = useStore(form.store, (state) => state.values);
  const busy = action.busy || tree.busy || sprint.busy;
  const label = kind === "pbi" ? "PBI" : kind;
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    element?.querySelector("input")?.focus();
    return () => element?.close();
  }, []);
  function dismiss() {
    if (!busy) {
      dialog.current?.close();
      close();
    }
  }
  return (
    <dialog
      ref={dialog}
      aria-label={"New " + label}
      onCancel={(event) => {
        event.stopPropagation();
        event.preventDefault();
        dismiss();
      }}
      className="m-auto w-[calc(100%-28px)] max-w-[460px] rounded-2xl border border-divider bg-raised p-6 text-sm text-foreground shadow-xl backdrop:bg-scrim wrap-anywhere"
    >
      {saved ? (
        <Receipt release={fields.release} item={saved} props={props} close={dismiss} />
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            event.stopPropagation();
            void form.handleSubmit();
          }}
        >
          <fieldset disabled={busy} className="space-y-5 min-w-0">
            <div>
              <h2 className="text-xl font-semibold">New {label}</h2>
              <p className="mt-1 text-muted">{product.name}</p>
            </div>
            <div>
              <label className="block font-medium mb-2" htmlFor={id}>
                {kind === "pbi" ? "PBI title" : "New " + kind + " name"}
              </label>
              <input
                id={id}
                className={controlInput()}
                required
                maxLength={120}
                value={fields.name}
                onChange={(event) => form.setFieldValue("name", event.target.value)}
              />
            </div>
            <Relationships
              props={props}
              fields={fields}
              setParent={(value) => form.setFieldValue("parent", value)}
              setRelease={(value) => form.setFieldValue("release", value)}
            />
            {onCreated && (
              <p className="text-muted">
                This {kind} is saved separately and will remain if you cancel the next step.
              </p>
            )}
            {action.feedback && <ActionFeedback feedback={action.feedback} />}
            <div className="flex justify-end gap-3">
              <button type="button" onClick={dismiss}>
                Cancel
              </button>
              <Button
                loading={action.busy}
                disabled={!fields.name.trim() || Boolean(parentOf(kind) && !fields.parent)}
                className={actionButton()}
              >
                Create {kind === "pbi" ? "draft PBI" : label}
              </Button>
            </div>
          </fieldset>
        </form>
      )}
    </dialog>
  );
}

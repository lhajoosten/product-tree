import { useRef, useState, useLayoutEffect, type ReactNode } from "react";
import type { TreeSnapshot, Specification } from "@/api/generated/types.gen";
import { useAppForm, useStore } from "@/core/form/use-app-form";
import { DialogNotifications } from "@/core/components/Feedback";
import { skipped } from "@/core/query/query";
import { actionButton, controlInput } from "@/core/ui/controls";
import { Select } from "@/core/ui/Select";
import { Button } from "@/core/ui/Button";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";
import { ActionFeedback } from "@/features/identity/components/controls";
import {
  Duplicating,
  copies,
  copyRequest,
  destination,
  type CopyPreview,
} from "../lib/duplicating";
import type { MoveScope } from "../lib/moving";
import { useDuplicate } from "../hooks/use-duplicate";
import { useSpecification } from "../hooks/use-specification";

type Context = { tree: TreeSnapshot; enabled: boolean; scope: MoveScope; children: ReactNode };
export function DuplicateProvider({ tree, enabled, scope, children }: Context) {
  const [preview, set] = useState<CopyPreview>();
  return (
    <Duplicating value={enabled ? copies(tree, set) : () => undefined}>
      {children}
      {enabled && preview && <CopyDialog {...preview} scope={scope} close={() => set(undefined)} />}
    </Duplicating>
  );
}

type Props = CopyPreview & { scope: MoveScope; close: () => void };
function CopyDialog(props: Props) {
  const { tree, item, close } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  const action = useIdentityAction();
  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  const parent = item.kind === "task" ? tree.tasks?.find((t) => t.id === item.id)?.pbi_id : item.id;
  return (
    <dialog
      ref={dialog}
      aria-labelledby="copy-title"
      onCancel={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!action.busy) close();
      }}
      className="fixed inset-0 m-auto max-h-[90dvh] w-[min(30rem,92vw)] space-y-4 overflow-auto rounded-xl border border-divider bg-raised p-5 text-sm wrap-anywhere text-foreground shadow-xl backdrop:bg-black/40"
    >
      <h2 id="copy-title" className="text-xl font-semibold">
        Duplicate {item.kind === "pbi" ? "PBI" : item.kind}
      </h2>
      {item.kind === "pbi" || item.kind === "task" ? (
        <LoadDetails {...props} action={action} parent={parent ?? ""} />
      ) : (
        <CopyForm {...props} action={action} />
      )}
      <DialogNotifications />
    </dialog>
  );
}

type FormProps = Props & { action: ReturnType<typeof useIdentityAction> };
function LoadDetails(props: FormProps & { parent: string }) {
  const { scope, parent, close } = props;
  const spec = useSpecification(scope.accountId, {
    workspace_id: scope.workspaceId,
    product_id: scope.productId,
    pbi_id: parent,
  });
  if (spec.isError)
    return (
      <div className="flex justify-between">
        <button className={actionButton({ tone: "secondary" })} onClick={close}>
          Cancel
        </button>
        <button className={actionButton()} onClick={() => void spec.refetch()}>
          Retry loading details
        </button>
      </div>
    );
  if (spec.isPending) return <output>Loading details…</output>;
  if (props.item.kind === "task" && !spec.data.tasks.some((t) => t.id === props.item.id))
    return (
      <div>
        <p role="alert">This task moved. Reopen it to review the destination.</p>
        <button className={actionButton()} onClick={close}>
          Close
        </button>
      </div>
    );
  return <CopyForm {...props} spec={spec.data} />;
}

function Details({ spec, item, tree, parent }: CopyProps) {
  if (item.kind === "task") {
    const task = spec?.tasks.find((t) => t.id === item.id);
    return (
      <p>
        Under {tree.pbis.find((p) => p.id === parent)?.name}. Copies change and limits only.
        Criterion links stay with the original. {task?.change} {task?.limits}
      </p>
    );
  }
  if (!spec) return <p>Creates an empty {item.kind} in this product.</p>;
  return (
    <div className="space-y-2">
      <p>New draft at the top of the backlog. No estimate, release or sprint.</p>
      <details>
        <summary className="cursor-pointer text-link">
          Specification and {spec.criteria.length}{" "}
          {spec.criteria.length === 1 ? "acceptance criterion" : "acceptance criteria"}
        </summary>
        {Object.entries({
          Goal: spec.goal,
          Scope: spec.scope,
          Rules: spec.rules,
          Examples: spec.examples,
          Questions: spec.questions,
        }).map(
          ([label, text]) =>
            text && (
              <p key={label}>
                <strong>{label}</strong> {text}
              </p>
            ),
        )}
        <ul className="list-disc pl-5">
          {spec.criteria.map((c) => (
            <li key={c.id}>{c.text}</li>
          ))}
        </ul>
      </details>
    </div>
  );
}

type CopyProps = FormProps & { spec?: Specification; parent?: string };
function CopyForm(props: CopyProps) {
  const { scope, item, spec, parent, close } = props;
  const { action } = props;
  const choice = destination(props);
  const copy = useDuplicate(scope, item.kind === "task" && parent ? [parent] : []);
  const busy = action.busy || copy.busy;
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    input.current?.select();
  }, []);
  const form = useAppForm({
    defaultValues: {
      name: ("Copy of " + item.name).slice(0, 120),
      destination: choice?.initial ?? parent ?? "",
    },
    onSubmit: ({ value }) =>
      action.run(async () => {
        const request = copyRequest(
          item,
          value.name.trim(),
          value.destination,
          spec?.revision ?? 0,
        );
        if ((await copy.run(request)) !== skipped) close();
      }, "Could not duplicate this item."),
  });
  const fields = useStore(form.store, (state) => state.values);
  return (
    <form
      className="space-y-4"
      aria-busy={busy}
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy && fields.name.trim()) void form.handleSubmit();
      }}
    >
      <p className="text-muted">From {item.name}</p>
      <label className="block font-medium">
        Name
        <input
          ref={input}
          className={controlInput()}
          required
          maxLength={120}
          disabled={busy}
          value={fields.name}
          onChange={(event) => form.setFieldValue("name", event.target.value)}
        />
      </label>
      {choice && (
        <Select
          disabled={busy}
          label={choice.label}
          options={choice.options}
          value={fields.destination}
          onValueChange={(id) => form.setFieldValue("destination", id)}
        />
      )}
      <Details {...props} />
      <p className="rounded-lg bg-inset p-3 text-muted">
        Children, history, approvals, evidence and assignments stay with the original.
      </p>
      {action.feedback && <ActionFeedback feedback={action.feedback} />}
      <div className="flex justify-end gap-2">
        <button
          type="button"
          className={actionButton({ tone: "secondary" })}
          disabled={busy}
          onClick={close}
        >
          Cancel
        </button>
        <Button
          className={actionButton()}
          loading={action.busy}
          disabled={busy || !fields.name.trim()}
        >
          Duplicate
        </Button>
      </div>
    </form>
  );
}

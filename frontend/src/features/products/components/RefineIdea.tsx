import { useState, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import type { IdeaSummary, RefineIdeaData } from "@/api/generated/types.gen";
import { refine } from "@/api/ideas";
import { skipped, useAppMutation } from "@/core/query/query";
import { Select } from "@/core/ui/Select";
import { actionButton } from "@/core/ui/controls";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";
import { ActionFeedback } from "@/features/identity/components/controls";
import { useTreeWrite } from "../hooks/use-tree-write";
import { workReferences } from "../lib/work-reference";
import { CreateWork, parents } from "./CreateWork";
import type { BranchProps } from "./BranchScope";

type Props = { idea: IdeaSummary; context: BranchProps };
export function RefineIdea({ idea, context }: Props) {
  const [selected, open] = useState<IdeaSummary>();
  return (
    <>
      <button
        className="min-h-10 rounded-lg bg-selection px-3 text-sm font-medium text-link hover:bg-hover"
        aria-haspopup="dialog"
        aria-label={"Refine " + idea.title}
        onClick={() => open(idea)}
      >
        Refine
      </button>
      {selected && <Refinement idea={selected} context={context} close={() => open(undefined)} />}
    </>
  );
}

function Refinement({ idea, context, close }: Props & { close: () => void }) {
  const { tree, workspace, product, accountId } = context;
  const [mode, choose] = useState<"new" | "link">("new");
  const [target, set] = useState("");
  const [creating, create] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  const action = useIdentityAction();
  const mutation = useAppMutation({
    ...useTreeWrite(accountId, workspace.id, product.id),
    meta: { toast: { success: "Idea moved to Refined ideas." } },
    mutationFn: (body: RefineIdeaData["body"]) =>
      refine({ workspace_id: workspace.id, product_id: product.id, idea_id: idea.id }, body),
  });
  const busy = mutation.busy || action.busy;
  const reference = workReferences(tree.pbis, "P");
  const options =
    mode === "new"
      ? parents(tree, "feature")
      : tree.pbis.map((p) => ({ value: p.id, label: p.name + " · " + reference(p.id) }));
  const valid = options.some((o) => o.value === target);
  function submit() {
    const revision = idea.revision;
    void action.run(async () => {
      if (
        (await mutation.run(
          mode === "new"
            ? { kind: "new", feature_id: target, revision }
            : { kind: "link", pbi_id: target, revision },
        )) !== skipped
      )
        close();
    }, "Check Refined ideas before retrying. This idea may already have been refined.");
  }
  return (
    <dialog
      ref={dialog}
      aria-label="Refine idea"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) close();
      }}
      className="fixed inset-0 m-auto max-h-[90dvh] w-[min(32rem,92vw)] space-y-4 overflow-y-auto rounded-xl border border-divider bg-raised p-5 text-foreground shadow-xl backdrop:bg-black/50"
    >
      <h2 className="text-xl font-semibold">Refine idea</h2>
      <p className="wrap-anywhere">{idea.title}</p>
      <Select
        label="Outcome"
        disabled={busy}
        value={mode}
        options={[
          { value: "new", label: "Create at top of backlog" },
          { value: "link", label: "Link without changing rank" },
        ]}
        onValueChange={(value) => {
          choose(value);
          set("");
        }}
      />
      <Select
        label={mode === "new" ? "Feature" : "Existing PBI"}
        value={valid ? target : ""}
        disabled={busy}
        options={[{ value: "", label: "Choose…" }, ...options]}
        onValueChange={set}
      />
      {mode === "new" && (
        <button
          type="button"
          disabled={busy}
          className="min-h-10 text-sm text-link"
          onClick={() => create(true)}
        >
          + New feature
        </button>
      )}
      <p className="text-sm text-muted">
        The idea and its history stay in the Inbox. New features and epics are saved separately.
      </p>
      {action.feedback && <ActionFeedback feedback={action.feedback} />}
      <div className="flex justify-end gap-2">
        <button className={actionButton({ tone: "secondary" })} disabled={busy} onClick={close}>
          Cancel
        </button>
        <button className={actionButton()} disabled={!valid || busy} onClick={submit}>
          Refine
        </button>
      </div>
      {creating &&
        createPortal(
          <CreateWork
            {...context}
            request={{ kind: "feature", key: "product" }}
            onCreated={(item) => {
              set(item.id);
              create(false);
            }}
            close={() => create(false)}
          />,
          document.body,
        )}
    </dialog>
  );
}

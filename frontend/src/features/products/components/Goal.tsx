import { useWorkEditor } from "../hooks/use-work-editor";
import { useLayoutEffect, useRef, type KeyboardEvent, type RefObject } from "react";
import { Pencil } from "@/core/icons";
import { useAppForm, useStore } from "@/core/form/use-app-form";
import { skipped } from "@/core/query/query";
import { actionButton, controlInput } from "@/core/ui/controls";
import { Button } from "@/core/ui/Button";
import { ActionFeedback } from "@/features/identity/components/controls";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";
import { useEditorFocus } from "../hooks/use-editor-focus";
import { useDraftSave } from "../hooks/use-draft-save";
import { useSavedVersion } from "../hooks/use-saved-version";
import type { Specification, TreeSnapshot } from "@/api/generated/types.gen";
import type { DraftPath } from "@/api/specification";

export type GoalContext = {
  accountId: string;
  path: DraftPath;
  goalState?: RefObject<"dirty" | "busy" | undefined>;
};
type Props = GoalContext & { draft: Specification };

export function canEditGoal(tree: TreeSnapshot, id: string) {
  const item = tree.pbis.find((p) => p.id === id);
  return (
    !!item &&
    ["draft", "ready", "in_progress"].includes(item.stage ?? "draft") &&
    !tree.tasks?.some(
      (t) => t.pbi_id === id && !["todo", "in_progress", "cancelled"].includes(t.stage ?? "todo"),
    )
  );
}

export function Goal({
  draft,
  context,
  editing,
  setEditing,
}: {
  draft: Specification;
  context: GoalContext;
  editing?: Specification;
  setEditing: (value?: Specification) => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const restore = useRef(false);
  useLayoutEffect(() => {
    if (!editing && restore.current) {
      restore.current = false;
      trigger.current?.focus({ preventScroll: true });
    }
  }, [editing]);
  function finish() {
    restore.current = true;
    setEditing();
  }
  if (editing)
    return (
      <div>
        <dt className="sr-only">Goal</dt>
        <dd>
          <GoalEditor {...context} draft={editing} finish={finish} />
        </dd>
      </div>
    );
  return (
    <div>
      <dt className="flex items-center justify-between font-semibold">
        Goal
        <button
          type="button"
          ref={trigger}
          aria-label="Edit goal"
          title="Edit goal"
          className="inline-grid size-8 place-items-center rounded-md text-link hover:bg-hover"
          onClick={() => setEditing(draft)}
        >
          <Pencil size={15} aria-hidden="true" />
        </button>
      </dt>
      <dd className="mt-1 whitespace-pre-wrap leading-relaxed">{draft.goal || "No goal yet."}</dd>
    </div>
  );
}

function GoalEditor({ accountId, path, draft, finish, goalState }: Props & { finish: () => void }) {
  useWorkEditor();
  const mutation = useDraftSave(accountId, path, false);
  const action = useIdentityAction();
  const { review, accept } = useSavedVersion(accountId, path);
  const busy = mutation.busy || action.busy || review.isFetching;
  const saved = review.isSuccess && !review.isFetching ? review.data : undefined;
  const base = saved && saved.revision > draft.revision ? saved : draft;
  const form = useAppForm({
    defaultValues: { goal: draft.goal },
    onSubmit: ({ value }) =>
      action.run(async () => {
        if (
          (await mutation.run({ kind: "goal", revision: base.revision, goal: value.goal })) !==
          skipped
        )
          finish();
      }, "Could not save this goal."),
  });
  const goal = useStore(form.store, (state) => state.values.goal);
  const dirty = goal !== draft.goal;
  const editor = useEditorFocus(dirty && !action.busy, goalState, busy);
  function cancel() {
    if (saved) accept();
    finish();
  }
  function escape(event: KeyboardEvent) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    if (!busy) cancel();
  }
  return (
    <form
      ref={editor}
      className="scroll-mt-20 space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy) void form.handleSubmit();
      }}
    >
      <label className="block font-semibold">
        Goal
        <textarea
          onKeyDown={escape}
          className={controlInput({ className: "mt-2 min-h-24 font-normal" })}
          maxLength={10000}
          disabled={busy}
          value={goal}
          onChange={(event) => form.setFieldValue("goal", event.target.value)}
        />
      </label>
      <p className="metadata">
        Draft · Revision {draft.revision}. Saving updates the goal without approving the PBI.
      </p>
      <GoalReview
        feedback={action.feedback}
        busy={busy}
        reload={() => void review.refetch()}
        escape={escape}
        saved={saved}
        failed={review.isError}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          className={actionButton()}
          onKeyDown={escape}
          loading={action.busy}
          disabled={busy || goal === base.goal}
        >
          {base === draft ? "Save goal" : "Replace goal in revision " + base.revision}
        </Button>
        <button
          type="button"
          onKeyDown={escape}
          className={actionButton({ tone: "secondary" })}
          disabled={busy}
          onClick={cancel}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

function GoalReview({
  feedback,
  busy,
  reload,
  escape,
  saved,
  failed,
}: {
  feedback: ReturnType<typeof useIdentityAction>["feedback"];
  busy: boolean;
  reload: () => void;
  escape: (event: KeyboardEvent) => void;
  saved?: Specification;
  failed: boolean;
}) {
  return (
    <>
      {feedback && <ActionFeedback feedback={feedback} />}
      {feedback && (
        <button
          type="button"
          className="font-semibold text-link hover:underline"
          disabled={busy}
          onClick={reload}
          onKeyDown={escape}
        >
          Review saved version
        </button>
      )}
      {failed && <p role="alert">Could not load the saved version.</p>}
      {saved && (
        <div className="rounded-lg bg-inset p-3">
          <strong>Saved goal · Revision {saved.revision}</strong>
          <p className="whitespace-pre-wrap">{saved.goal || "No goal yet."}</p>
        </div>
      )}
    </>
  );
}

import { useComposerFocus } from "../hooks/use-composer-focus";
import type { NewNote, Note } from "@/api/generated/types.gen";
import { saveNote } from "@/api/tree";
import { useAppForm, useStore } from "@/core/form/use-app-form";
import { skipped, useAppMutation } from "@/core/query/query";
import { actionButton, controlInput } from "@/core/ui/controls";
import { Button } from "@/core/ui/Button";
import { Check, Plus } from "@/core/icons";
import { ActionFeedback } from "@/features/identity/components/controls";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";
import { useTreeWrite } from "../hooks/use-tree-write";
import { useEditorFocus } from "../hooks/use-editor-focus";
import { recentActivity } from "../lib/activity";
import type { BranchProps } from "./BranchScope";

function Attribution({ actor, at, accountId }: { actor: string; at: string; accountId: string }) {
  return (
    <span className="mt-1 block text-xs text-muted">
      <span title={actor}>{actor === accountId ? "You" : "Member " + actor.slice(-8)}</span> ·{" "}
      <time dateTime={at}>{new Date(at).toLocaleString()}</time>
    </span>
  );
}

function revealEntry(id: string) {
  const entry = document.getElementById("note-" + id);
  const closed = entry?.closest("details");
  if (closed) closed.open = true;
  entry?.focus();
}

export function RecentActivity({ tree, product, current, accountId, select }: BranchProps) {
  const changes = recentActivity(tree, product, current);
  return (
    <section aria-label="Recent activity">
      <h2 className="mb-2 text-base font-semibold">Recent activity</h2>
      {!changes.length && <p className="text-sm text-muted">No recent activity.</p>}
      <ul className="divide-y divide-divider">
        {changes.map(({ id, target, action, actor, at, text }) => (
          <li className="py-2 text-sm wrap-anywhere" key={id + action}>
            <button
              className="block text-left hover:text-link hover:underline"
              onClick={() => (target.key === current.key ? revealEntry(id) : select(target.key))}
            >
              <span>{action}</span> · {target.name}
              {text && <span className="mt-1 line-clamp-2 text-muted">{text}</span>}
            </button>
            <Attribution actor={actor} at={at} accountId={accountId} />
          </li>
        ))}
      </ul>
    </section>
  );
}

type Kind = NewNote["kind"];
function Composer({
  kind,
  busy,
  submit,
  cancel,
}: {
  kind: Kind;
  busy: boolean;
  submit: (text: string) => Promise<void>;
  cancel: () => void;
}) {
  const form = useAppForm({
    defaultValues: { text: "" },
    onSubmit: ({ value }) => submit(value.text.trim()),
  });
  const text = useStore(form.store, (state) => state.values.text);
  const ref = useEditorFocus(Boolean(text), undefined, busy, "nearest");
  return (
    <form
      ref={ref}
      className="mt-3 space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy && text.trim()) void form.handleSubmit();
      }}
    >
      <label className="block">
        {kind === "epic" ? "Question" : "Decision"}
        <textarea
          className={controlInput({ className: "mt-1 min-h-24" })}
          maxLength={2000}
          required
          disabled={busy}
          value={text}
          onKeyDown={(event) => {
            if (event.key === "Escape" && !busy) {
              event.stopPropagation();
              event.preventDefault();
              cancel();
            }
          }}
          onChange={(event) => form.setFieldValue("text", event.target.value)}
        />
      </label>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" className={actionButton()} disabled={!text.trim()} loading={busy}>
          Save {kind === "epic" ? "question" : "decision"}
        </Button>
        <button
          type="button"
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

function Entry({
  note,
  accountId,
  resolve,
  busy,
}: {
  note: Note;
  accountId: string;
  resolve?: () => void;
  busy: boolean;
}) {
  return (
    <div
      id={"note-" + note.id}
      tabIndex={-1}
      className="flex scroll-mt-24 items-start gap-1 border-b border-divider py-3"
    >
      <div className="min-w-0 flex-1">
        <p className="whitespace-pre-wrap wrap-anywhere">{note.text}</p>
        <Attribution actor={note.actor_id} at={note.created_at} accountId={accountId} />
        {note.resolved_at && note.resolved_by && (
          <div className="mt-2 text-xs text-muted">
            Resolved
            <Attribution actor={note.resolved_by} at={note.resolved_at} accountId={accountId} />
          </div>
        )}
      </div>
      {resolve && (
        <button
          type="button"
          disabled={busy}
          className="grid size-9 shrink-0 place-items-center rounded-md text-link hover:bg-hover"
          onClick={resolve}
          title={note.epic_id ? "Resolve question" : "Resolve decision"}
          aria-label={note.epic_id ? "Resolve question" : "Resolve decision"}
        >
          <Check size={16} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

const prompts = {
  epic: {
    field: "epic_id",
    title: "Open questions",
    empty: "No open questions.",
    add: "Add question",
  },
  feature: {
    field: "feature_id",
    title: "Decisions",
    empty: "No current decisions.",
    add: "Record decision",
  },
} as const;

function Discussion({
  tree,
  current,
  accountId,
  workspace,
  product,
  kind,
}: BranchProps & { kind: Kind }) {
  const { field, title, empty, add } = prompts[kind];
  const notes = (tree.notes ?? []).filter((n) => n[field] === current.id);
  const resolved = notes.filter((n) => n.resolved_at);
  const active = notes.filter((n) => !n.resolved_at);
  const editable = workspace.role !== "viewer";
  const mutation = useAppMutation({
    ...useTreeWrite(accountId, workspace.id, product.id),
    mutationFn: (change: NewNote | { resolve: string }) =>
      saveNote(workspace.id, product.id, change),
    meta: { toast: { success: "Entry saved." } },
  });
  const action = useIdentityAction();
  const busy = mutation.busy || action.busy;
  const { adding, trigger, close, setAdding } = useComposerFocus(busy);
  async function save(change: NewNote | { resolve: string }) {
    await action.run(async () => {
      if ((await mutation.run(change)) === skipped) return;
      close();
    }, "Could not save this entry. Check the latest activity before retrying.");
  }
  return (
    <section className="rounded-xl bg-inset p-4 text-sm">
      <h2 className="text-base font-semibold">{title}</h2>
      {active.map((note) => (
        <Entry
          key={note.id}
          note={note}
          accountId={accountId}
          busy={busy || adding}
          resolve={editable ? () => void save({ resolve: note.id }) : undefined}
        />
      ))}
      {!active.length && <p className="my-2 text-muted">{empty}</p>}
      {editable && !adding && (
        <button
          type="button"
          ref={trigger}
          className="mt-1 inline-flex min-h-10 items-center gap-2 font-semibold text-link hover:underline"
          disabled={busy}
          onClick={() => setAdding(true)}
        >
          <Plus size={15} aria-hidden="true" />
          {add}
        </button>
      )}
      {adding && editable && (
        <Composer
          kind={kind}
          busy={busy}
          submit={(text) => save({ kind, id: current.id, text })}
          cancel={close}
        />
      )}
      {action.feedback && <ActionFeedback feedback={action.feedback} />}
      {!!resolved.length && (
        <details className="mt-3">
          <summary className="cursor-pointer text-muted">
            Resolved entries ({resolved.length})
          </summary>
          {resolved.map((note) => (
            <Entry key={note.id} accountId={accountId} note={note} busy={false} />
          ))}
        </details>
      )}
    </section>
  );
}

export function BranchActivity(props: BranchProps & { kind: Kind }) {
  return (
    <div className="mt-5 min-w-0 space-y-6">
      <Discussion {...props} />
      <RecentActivity {...props} />
    </div>
  );
}

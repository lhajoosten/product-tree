import { useLayoutEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import type {
  Idea,
  IdeaSummary,
  Item,
  TreeSnapshot,
  WorkspaceSummary,
} from "@/api/generated/types.gen";
import { saveIdea, type Change } from "@/api/ideas";
import { Inbox } from "@/core/icons";
import { PageHeading } from "@/core/components/PageHeading";
import { productBody, productHeading } from "@/core/ui/product-layout";
import { actionButton, controlInput } from "@/core/ui/controls";
import { useAppForm, useStore } from "@/core/form/use-app-form";
import { skipped, useAppMutation } from "@/core/query/query";
import { ActionFeedback } from "@/features/identity/components/controls";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";
import { useTreeWrite } from "../hooks/use-tree-write";
import { useIdea } from "../hooks/use-idea";
import { useEditorFocus } from "../hooks/use-editor-focus";
import { Attribution } from "./Activity";
import { RefineIdea } from "./RefineIdea";
import type { BranchProps } from "./BranchScope";
import { NewWorkButton } from "./NewWorkButton";
type Product = { workspace: WorkspaceSummary; product: Item; tree: TreeSnapshot };
type Props = Product & { accountId: string };
function pending(tree: TreeSnapshot) {
  return tree.ideas?.filter((i) => i.action !== "archive" && !i.pbi_id) ?? [];
}
export function InboxLink({
  workspace,
  product,
  tree,
  active,
  close,
}: Product & { active?: boolean; close?: () => void }) {
  return (
    <Link
      to="/workspaces/$workspaceId/products/$productId"
      params={{ workspaceId: workspace.id, productId: product.id }}
      search={{ view: "inbox" }}
      hash="product"
      onClick={close}
      data-selected={active}
      aria-current={active ? "page" : undefined}
      className="flex min-h-10 items-center gap-2 rounded-md px-2 text-sm font-medium text-muted hover:bg-hover hover:text-foreground data-[selected=true]:bg-selection data-[selected=true]:text-link"
    >
      <Inbox aria-hidden="true" size={16} />
      Inbox <span className="ml-auto tabular-nums">{pending(tree).length}</span>
    </Link>
  );
}
function archivedIdeas(tree: TreeSnapshot) {
  return tree.ideas?.filter((i) => i.action === "archive") ?? [];
}
export function InboxPage(props: BranchProps) {
  const { tree, workspace } = props;
  const [selected, select] = useState<IdeaSummary | "new">();
  const [archive, showArchive] = useState(false);
  const editable = workspace.role !== "viewer";
  const archived = editable && archive;
  const rows = archived ? archivedIdeas(tree) : pending(tree);
  return (
    <div data-product-body data-inbox className={productBody()}>
      <div className={productHeading()}>
        <PageHeading focus>Inbox</PageHeading>
        {editable && <NewWorkButton label="Capture idea" onClick={() => select("new")} />}
      </div>
      <div className="mt-5 grid gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <section className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-semibold">
              {archived ? "Archived ideas" : "To consider"} · {rows.length}
            </h2>
            {editable && (
              <button
                className="min-h-10 rounded-md px-2 text-sm text-link hover:bg-hover"
                onClick={() => showArchive(!archive)}
              >
                {archive ? "Back to Inbox" : "Archived ideas"}
              </button>
            )}
          </div>
          {!rows.length && (
            <p className="py-6 text-muted">
              {archived
                ? "No archived ideas."
                : "No ideas to consider. Ideas stay here until they’re ready for the backlog."}
            </p>
          )}
          <IdeaRows rows={rows} select={select} context={props} />
        </section>
        <RefinedIdeas tree={tree} select={select} open={props.select} />
      </div>
      {selected && (editable || selected !== "new") && (
        <IdeaDialog
          {...props}
          selected={selected}
          close={(captured) => {
            select(undefined);
            if (captured) showArchive(false);
          }}
        />
      )}
    </div>
  );
}
type Actions = { close: () => void; save: (change: Change) => void; busy: boolean };
function IdeaDialog({
  selected,
  close,
  ...props
}: Props & { selected: IdeaSummary | "new"; close: (captured?: boolean) => void }) {
  const { accountId, workspace, product } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  const action = useIdentityAction();
  const mutation = useAppMutation({
    ...useTreeWrite(accountId, workspace.id, product.id),
    mutationFn: (change: Change) => saveIdea(workspace.id, product.id, change),
  });
  const busy = mutation.busy || action.busy;
  function save(change: Change) {
    if (!busy)
      void action.run(async () => {
        if ((await mutation.run(change)) !== skipped) close(selected === "new");
      }, "Could not save this idea. Reopen it to check for changes.");
  }
  const actions = { save, busy, close: () => close() };
  return (
    <dialog
      ref={dialog}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) close();
      }}
      aria-label="Idea"
      className="fixed inset-0 m-auto max-h-[90dvh] w-[min(32rem,92vw)] space-y-4 overflow-y-auto rounded-xl border border-divider bg-raised p-5 text-foreground shadow-xl backdrop:bg-black/50"
    >
      {selected === "new" ? (
        <IdeaForm {...actions} />
      ) : (
        <IdeaDetails {...props} {...actions} id={selected.id} />
      )}
      {action.feedback && <ActionFeedback feedback={action.feedback} />}
    </dialog>
  );
}
function IdeaDetails({
  accountId,
  workspace,
  product,
  id,
  ...actions
}: Props & Actions & { id: string }) {
  const result = useIdea(accountId, workspace.id, product.id, id);
  const [editing, edit] = useState<Idea>();
  if (result.isError)
    return (
      <>
        <button className="text-link" onClick={() => void result.refetch()}>
          Could not load idea. Retry
        </button>
        <button className={actionButton({ tone: "secondary" })} onClick={actions.close}>
          Close
        </button>
      </>
    );
  const idea = result.data?.[0];
  if (!idea)
    return (
      <>
        <output>Loading idea…</output>
        <button className={actionButton({ tone: "secondary" })} onClick={actions.close}>
          Close
        </button>
      </>
    );
  const archived = idea.action === "archive";
  const editable = workspace.role !== "viewer";
  if (editing && editable) return <IdeaForm {...actions} idea={editing} />;
  return (
    <>
      <h2 className="text-xl font-semibold wrap-anywhere">{idea.title}</h2>
      <p className="text-sm wrap-anywhere">{idea.source}</p>
      <p className="whitespace-pre-wrap wrap-anywhere">{idea.context}</p>
      {editable && !idea.pbi_id && (
        <div className="flex gap-2">
          {!archived && (
            <button className={actionButton()} disabled={actions.busy} onClick={() => edit(idea)}>
              Edit idea
            </button>
          )}
          <button
            disabled={actions.busy}
            className={actionButton({ tone: "secondary" })}
            onClick={() =>
              actions.save({
                id,
                body: { kind: archived ? "restore" : "archive", revision: idea.revision },
              })
            }
          >
            {archived ? "Restore" : "Archive"}
          </button>
        </div>
      )}
      <button
        type="button"
        className={actionButton({ tone: "secondary" })}
        disabled={actions.busy}
        onClick={actions.close}
      >
        Close
      </button>
      <h3 className="font-semibold">History</h3>
      {result.data?.map((row) => (
        <details key={row.revision} className="text-sm wrap-anywhere">
          <summary className="cursor-pointer capitalize">
            {row.action} · {row.title}
            <Attribution actor={row.actor_id} at={row.created_at} accountId={accountId} />
          </summary>
          <p>{row.source}</p>
          <p className="whitespace-pre-wrap">{row.context}</p>
        </details>
      ))}
    </>
  );
}
function ideaFields(idea?: Idea) {
  return { title: idea?.title ?? "", context: idea?.context ?? "", source: idea?.source ?? "" };
}
function IdeaForm({ idea, busy, save, close }: Actions & { idea?: Idea }) {
  const initial = ideaFields(idea);
  const form = useAppForm({
    defaultValues: initial,
    onSubmit: ({ value }) =>
      save(
        idea
          ? { id: idea.id, body: { ...value, kind: "edit", revision: idea.revision } }
          : { body: value },
      ),
  });
  const value = useStore(form.store, (state) => state.values);
  const ref = useEditorFocus(
    value.title !== initial.title ||
      value.context !== initial.context ||
      value.source !== initial.source,
    undefined,
    busy,
    "nearest",
  );
  return (
    <form
      ref={ref}
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (value.title.trim() && !busy) void form.handleSubmit();
      }}
    >
      <h2 className="text-xl font-semibold">{idea ? "Edit idea" : "Capture idea"}</h2>
      <label className="block">
        Title
        <input
          required
          maxLength={120}
          className={controlInput()}
          value={value.title}
          disabled={busy}
          onChange={(event) => form.setFieldValue("title", event.target.value)}
        />
      </label>
      <label className="block">
        Context (optional)
        <textarea
          rows={3}
          maxLength={10000}
          className={controlInput()}
          value={value.context}
          disabled={busy}
          onChange={(event) => form.setFieldValue("context", event.target.value)}
        />
      </label>
      <label className="block">
        Source (optional)
        <input
          maxLength={240}
          className={controlInput()}
          value={value.source}
          disabled={busy}
          onChange={(event) => form.setFieldValue("source", event.target.value)}
        />
      </label>
      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={close}
          className={actionButton({ tone: "secondary" })}
        >
          Cancel
        </button>
        <button type="submit" className={actionButton()} disabled={busy || !value.title.trim()}>
          Save idea
        </button>
      </div>
    </form>
  );
}

function IdeaRows({
  rows,
  select,
  context,
}: {
  rows: IdeaSummary[];
  select: (row: IdeaSummary) => void;
  context: BranchProps;
}) {
  return (
    <div className="divide-y divide-divider">
      {rows.map((row) => (
        <div key={row.id} className="flex items-center gap-2">
          <button
            aria-haspopup="dialog"
            className="block min-h-12 min-w-0 flex-1 rounded-md px-2 py-4 text-left wrap-anywhere hover:bg-hover"
            onClick={() => select(row)}
          >
            <strong>{row.title}</strong>
            <span className="block text-sm text-muted">
              {row.source ||
                (row.author_id === context.accountId ? "You" : "Member " + row.author_id.slice(-8))}
            </span>
          </button>
          {row.action !== "archive" && context.workspace.role !== "viewer" && (
            <RefineIdea context={context} idea={row} />
          )}
        </div>
      ))}
    </div>
  );
}

function RefinedIdeas({
  tree,
  select,
  open,
}: {
  tree: TreeSnapshot;
  select: (row: IdeaSummary) => void;
  open: BranchProps["select"];
}) {
  const rows = tree.ideas?.filter((row) => row.pbi_id) ?? [];
  const work = new Map(tree.pbis.map((p) => [p.id, p]));
  return (
    <section aria-label="Refined ideas" className="min-w-0 self-start rounded-xl bg-raised p-4">
      <h2 className="text-lg font-semibold">Refined ideas</h2>
      {!rows.length && <p className="mt-3 text-sm text-muted">Ideas stay here after refinement.</p>}
      {rows.map((row) => {
        const item = work.get(row.pbi_id ?? "");
        return (
          <div key={row.id} className="mt-2 border-t border-divider py-2 wrap-anywhere">
            <button
              aria-haspopup="dialog"
              className="min-h-10 text-left font-semibold hover:text-link"
              onClick={() => select(row)}
            >
              {row.title}
            </button>
            {item ? (
              <button
                className="block min-h-10 text-left text-sm text-link hover:underline"
                onClick={() => open("product/pbi/" + item.id)}
              >
                Open PBI · {item.name}
              </button>
            ) : (
              <p className="text-muted">Archived work</p>
            )}
          </div>
        );
      })}
    </section>
  );
}

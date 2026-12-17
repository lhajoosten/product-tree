import { useEffect, useRef, useState } from "react";
import type { Specification } from "@/api/generated/types.gen";
import { ApiRequestError } from "@/api/failure";
import { askSpecification, type DraftPath } from "@/api/specification";
import { ChevronDown, MessageCircleQuestion } from "@/core/icons";
import { Button } from "@/core/ui/Button";
import { actionButton, controlInput } from "@/core/ui/controls";
import { ActionFeedback } from "@/features/identity/components/controls";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";

type Props = { path: DraftPath; revision: number; reload: () => void };

function QuestionForm({ path, revision, reload }: Props) {
  const action = useIdentityAction();
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<string>();
  const [stale, setStale] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  function submit() {
    const value = question.trim();
    if (!value || action.busy || stale) return;
    void action.run(async () => {
      const controller = new AbortController();
      request.current = controller;
      setAnswer(undefined);
      try {
        const text = await askSpecification(path, revision, value, controller.signal);
        if (!controller.signal.aborted) setAnswer(text);
        return !controller.signal.aborted;
      } catch (error) {
        if (controller.signal.aborted) return false;
        if (error instanceof ApiRequestError && error.code === "specification_changed") {
          setStale(true);
          return false;
        }
        throw error;
      }
    }, "Could not answer this question. Try again.");
  }

  return (
    <form
      className="space-y-3 px-3 pb-3"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <label className="block text-sm font-medium">
        Your question
        <textarea
          className={controlInput({ className: "mt-1 block min-h-20 resize-y font-normal" })}
          rows={3}
          maxLength={1000}
          placeholder="What are the acceptance criteria?"
          value={question}
          onChange={(event) => {
            setQuestion(event.target.value);
            setAnswer(undefined);
          }}
          readOnly={action.busy}
          required
        />
      </label>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="metadata">Local model · Revision {revision}</span>
        <Button
          className={actionButton()}
          type="submit"
          disabled={!question.trim() || stale}
          loading={action.busy}
        >
          Ask
        </Button>
      </div>
      {action.busy && (
        <output className="block text-sm text-muted">Reading the saved specification…</output>
      )}
      {stale && (
        <div role="alert" className="text-sm">
          The specification changed.{" "}
          <button className="text-link underline" type="button" onClick={reload}>
            Reload specification
          </button>
        </div>
      )}
      {action.feedback && <ActionFeedback feedback={action.feedback} />}
      {answer && (
        <output className="block border-t border-divider pt-3 text-sm whitespace-pre-wrap wrap-anywhere">
          <strong className="mb-1 block">Answer</strong>
          {answer}
        </output>
      )}
    </form>
  );
}

function Disclosure(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <section className="mb-5 rounded-lg border border-divider bg-inset">
      <button
        className="group flex w-full items-center gap-2 rounded-lg p-3 text-left text-sm font-medium text-link hover:bg-hover"
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <MessageCircleQuestion aria-hidden size={17} className="shrink-0" />
        Ask about this specification
        <ChevronDown
          aria-hidden
          size={16}
          className="ml-auto shrink-0 group-aria-expanded:rotate-180"
        />
      </button>
      {open && <QuestionForm {...props} />}
    </section>
  );
}

type QuestionProps = {
  accountId: string;
  path: DraftPath;
  draft: Pick<Specification, "can_ask" | "revision">;
  taskId?: string;
  reload: () => void;
};

export function SpecificationQuestion({ accountId, path, draft, taskId, reload }: QuestionProps) {
  if (taskId || !draft.can_ask) return null;
  const { workspace_id, product_id, pbi_id } = path;
  return (
    <Disclosure
      key={[accountId, workspace_id, product_id, pbi_id, draft.revision].join("/")}
      path={path}
      revision={draft.revision}
      reload={reload}
    />
  );
}

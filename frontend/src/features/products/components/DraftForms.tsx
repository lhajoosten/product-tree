import { actionButton, controlInput } from "@/core/ui/controls";
import { useAppForm, useStore } from "@/core/form/use-app-form";
import { FormTextField } from "@/core/form/fields";
import { Checkbox } from "@/core/ui/Checkbox";
import { Button } from "@/core/ui/Button";
import type { Specification, TaskDetail, CriterionEdit } from "@/api/generated/types.gen";
import type { DraftEdit } from "@/api/specification";
import { useEditorFocus } from "@/features/products/hooks/use-editor-focus";

export const sections = [
  ["goal", "Goal"],
  ["scope", "Scope boundaries"],
  ["rules", "Domain rules"],
  ["examples", "Examples"],
  ["questions", "Unresolved questions"],
] as const;

type Props = {
  busy: boolean;
  draft: Specification;
  save: (edit: DraftEdit) => Promise<void>;
  cancel: () => void;
};

function Actions({ busy, title, cancel }: { busy: boolean; title: string; cancel: () => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      <Button loading={busy} className={actionButton()}>
        {title}
      </Button>
      <button type="button" className={actionButton({ tone: "secondary" })} onClick={cancel}>
        Cancel
      </button>
    </div>
  );
}

export function SpecificationForm({ busy, draft, save, cancel }: Props) {
  const { goal, scope, rules, examples, questions } = draft;
  const initialCriteria: CriterionEdit[] = draft.criteria;
  const form = useAppForm({
    defaultValues: { goal, scope, rules, examples, questions, criteria: initialCriteria },
    onSubmit: ({ value }) => save({ kind: "specification", revision: draft.revision, ...value }),
  });
  const criteria = useStore(form.store, (state) => state.values.criteria);
  const dirty = useStore(form.store, (state) => !state.isDefaultValue && !state.isSubmitting);
  const editor = useEditorFocus(dirty);
  return (
    <form
      ref={editor}
      className="scroll-mt-20 space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      {sections.map(([key, label]) => (
        <form.Field name={key} key={key}>
          {(field) => <FormTextField field={field} multiline maxLength={10000} label={label} />}
        </form.Field>
      ))}
      <fieldset className="space-y-3">
        <legend className="mb-2 text-sm font-semibold">Acceptance criteria</legend>
        {criteria.map((criterion, index) => (
          <div className="flex items-start gap-2" key={criterion.id ?? index}>
            <label className="flex flex-1 items-baseline gap-2 text-sm">
              <span className="font-medium text-link">AC{index + 1}</span>
              <textarea
                required
                maxLength={2000}
                className={controlInput({ className: "min-w-0 flex-1" })}
                value={criterion.text}
                onChange={(event) =>
                  form.setFieldValue(`criteria[${index}].text`, event.target.value)
                }
              />
            </label>
            {criterion.id === null && (
              <button
                type="button"
                aria-label={"Remove AC" + (index + 1)}
                className={actionButton({ tone: "secondary" })}
                onClick={() => void form.removeFieldValue("criteria", index)}
              >
                Remove
              </button>
            )}
          </div>
        ))}
        <button
          type="button"
          className={actionButton({ tone: "secondary" })}
          onClick={() => form.pushFieldValue("criteria", { id: null, text: "" })}
        >
          Add criterion
        </button>
      </fieldset>
      <Actions busy={busy} title="Save specification" cancel={cancel} />
    </form>
  );
}

export function TaskForm({ busy, draft, task, save, cancel }: Props & { task?: TaskDetail }) {
  const form = useAppForm({
    defaultValues: {
      name: task?.name ?? "",
      change: task?.change ?? "",
      limits: task?.limits ?? "",
      criterion_ids: task?.criterion_ids ?? [],
    },
    onSubmit: ({ value }) =>
      save({ kind: "task", revision: draft.revision, id: task?.id ?? null, ...value }),
  });
  const { name, criterion_ids: links } = useStore(form.store, (state) => state.values);
  const dirty = useStore(form.store, (state) => !state.isDefaultValue && !state.isSubmitting);
  const editor = useEditorFocus(dirty);
  return (
    <form
      ref={editor}
      className="scroll-mt-20 space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <label className="block text-sm font-medium">
        Task name
        <input
          className={controlInput({ className: "mt-1 block w-full font-normal" })}
          required
          maxLength={120}
          pattern={".*\\S.*"}
          value={name}
          onChange={(event) => form.setFieldValue("name", event.target.value)}
        />
      </label>
      <form.Field name="change">
        {(field) => (
          <FormTextField field={field} multiline maxLength={10000} label="Intended change" />
        )}
      </form.Field>
      <form.Field name="limits">
        {(field) => <FormTextField field={field} multiline maxLength={10000} label="Limits" />}
      </form.Field>
      <fieldset className="space-y-2">
        <legend className="mb-2 text-sm font-semibold">Relevant criteria</legend>
        {draft.criteria.length === 0 && (
          <p className="text-sm text-muted">No criteria yet. You can link them later.</p>
        )}
        {draft.criteria.map(({ id, text }, index) => (
          <Checkbox
            key={id}
            checked={links.includes(id)}
            onChange={(checked) =>
              form.setFieldValue(
                "criterion_ids",
                checked ? [...links, id] : links.filter((link) => link !== id),
              )
            }
          >
            <span className="font-medium text-link">AC{index + 1}</span>
            <span className="whitespace-pre-wrap">{text}</span>
          </Checkbox>
        ))}
      </fieldset>
      <Actions busy={busy} title="Save task" cancel={cancel} />
    </form>
  );
}

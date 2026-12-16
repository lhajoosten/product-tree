import { TextField } from "../../../core/ui/TextField";
import { Checkbox } from "../../../core/ui/Checkbox";
import { Button } from "../../../core/ui/Button";
import { useState } from "react";
import type { Specification, TaskDetail, CriterionEdit } from "../../../api/generated/types.gen";
import type { DraftEdit } from "../../../api/specification";
import { buttonClass, secondaryClass, inputClass } from "../../identity/lib/forms";
import { useEditorFocus } from "../hooks/use-editor-focus";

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
  save: (edit: DraftEdit) => void;
  cancel: () => void;
};

function Actions({ busy, title, cancel }: { busy: boolean; title: string; cancel: () => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      <Button loading={busy} className={buttonClass}>
        {title}
      </Button>
      <button type="button" className={secondaryClass} onClick={cancel}>
        Cancel
      </button>
    </div>
  );
}

export function SpecificationForm({ busy, draft, save, cancel }: Props) {
  const { goal, scope, rules, examples, questions } = draft;
  const [notes, setNotes] = useState({ goal, scope, rules, examples, questions });
  const [criteria, setCriteria] = useState<CriterionEdit[]>(draft.criteria);
  const form = useEditorFocus();
  return (
    <form
      ref={form}
      className="scroll-mt-20 space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        save({ kind: "specification", revision: draft.revision, ...notes, criteria });
      }}
    >
      {sections.map(([key, label]) => (
        <TextField
          multiline
          maxLength={10000}
          key={key}
          label={label}
          value={notes[key]}
          onChange={(value) => setNotes({ ...notes, [key]: value })}
        />
      ))}
      <fieldset className="space-y-3">
        <legend className="mb-2 text-sm font-semibold">Acceptance criteria</legend>
        {criteria.map((criterion, index) => (
          <div className="flex items-start gap-2" key={criterion.id ?? index}>
            <label className="flex flex-1 items-baseline gap-2 text-sm">
              <span className="font-medium text-teal-900">AC{index + 1}</span>
              <textarea
                required
                maxLength={2000}
                className={inputClass + " min-w-0 flex-1"}
                value={criterion.text}
                onChange={(event) =>
                  setCriteria(criteria.with(index, { ...criterion, text: event.target.value }))
                }
              />
            </label>
            {criterion.id === null && (
              <button
                type="button"
                aria-label={"Remove AC" + (index + 1)}
                className={secondaryClass}
                onClick={() => setCriteria(criteria.filter((_, i) => i !== index))}
              >
                Remove
              </button>
            )}
          </div>
        ))}
        <button
          type="button"
          className={secondaryClass}
          onClick={() => setCriteria([...criteria, { id: null, text: "" }])}
        >
          Add criterion
        </button>
      </fieldset>
      <Actions busy={busy} title="Save specification" cancel={cancel} />
    </form>
  );
}

export function TaskForm({ busy, draft, task, save, cancel }: Props & { task?: TaskDetail }) {
  const [name, setName] = useState(task?.name ?? "");
  const [change, setChange] = useState(task?.change ?? "");
  const [limits, setLimits] = useState(task?.limits ?? "");
  const [links, setLinks] = useState(task?.criterion_ids ?? []);
  const form = useEditorFocus();
  return (
    <form
      ref={form}
      className="scroll-mt-20 space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        save({
          kind: "task",
          revision: draft.revision,
          id: task?.id ?? null,
          name,
          change,
          limits,
          criterion_ids: links,
        });
      }}
    >
      <label className="block text-sm font-medium">
        Task name
        <input
          className={inputClass + " mt-1 block w-full font-normal"}
          required
          maxLength={120}
          pattern={".*\\S.*"}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <TextField
        multiline
        maxLength={10000}
        label="Intended change"
        value={change}
        onChange={setChange}
      />
      <TextField multiline maxLength={10000} label="Limits" value={limits} onChange={setLimits} />
      <fieldset className="space-y-2">
        <legend className="mb-2 text-sm font-semibold">Relevant criteria</legend>
        {draft.criteria.length === 0 && (
          <p className="text-sm text-slate-600">No criteria yet. You can link them later.</p>
        )}
        {draft.criteria.map(({ id, text }, index) => (
          <Checkbox
            key={id}
            checked={links.includes(id)}
            onChange={(checked) =>
              setLinks(checked ? [...links, id] : links.filter((link) => link !== id))
            }
          >
            <span className="font-medium text-teal-900">AC{index + 1}</span>
            <span className="whitespace-pre-wrap">{text}</span>
          </Checkbox>
        ))}
      </fieldset>
      <Actions busy={busy} title="Save task" cancel={cancel} />
    </form>
  );
}

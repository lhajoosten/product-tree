import { useId, useState } from "react";
import { SlidersHorizontal, X } from "@/core/icons";
import { Button } from "@/core/ui/Button";
import { Dropdown } from "@/core/ui/Dropdown";
import { TextField } from "@/core/ui/TextField";
import { quickViews, views, type Filters, type Selection, type View } from "../lib/backlog-views";

type Props = {
  filters: Filters;
  update: (next: Filters) => void;
  counts: Record<View, number>;
};

function describe({ text, view, progress }: Selection) {
  return [view, text.trim(), progress && "Progress"].filter(Boolean).join(" · ");
}

function currentName({ text, view, progress, saved }: Filters) {
  return saved.find(
    ({ selection }) =>
      selection.view === view && selection.text === text.trim() && selection.progress === progress,
  )?.name;
}

export function BacklogViews(props: Props) {
  const active = currentName(props.filters) ?? quickViews.find((v) => v === props.filters.view);
  return (
    <Dropdown
      label={active ? "Views, active view " + active : "Views"}
      triggerClassName="flex min-h-10 items-center gap-2 rounded-md px-2 text-sm font-medium hover:bg-hover"
      trigger={
        <>
          <SlidersHorizontal size={16} aria-hidden="true" />
          <span className="max-w-40 truncate data-[active=true]:text-link" data-active={!!active}>
            {active ?? "Views"}
          </span>
        </>
      }
      panelClassName="w-[min(21rem,calc(100%-2rem))] top-24 right-4 sm:right-8 text-sm supports-[top:anchor(bottom)]:top-[min(calc(anchor(bottom)+4px),28dvh)] supports-[right:anchor(right)]:right-[clamp(1rem,anchor(right),100%-22rem)]"
    >
      <BacklogViewChoices {...props} />
    </Dropdown>
  );
}

export function BacklogViewChoices({ filters, counts, update }: Props) {
  const countId = useId();
  const [draft, setDraft] = useState("");
  const name = draft.trim();
  const { view, text, progress, saved } = filters;
  const taken = [...views, ...quickViews, ...saved.map((entry) => entry.name)].some(
    (other) => other.toLowerCase() === name.toLowerCase(),
  );
  const current = currentName(filters);

  function apply(element: HTMLElement, next: Filters) {
    element.closest<HTMLElement>("[popover]")?.hidePopover();
    update(next);
  }
  return (
    <>
      <fieldset aria-label="Quick views">
        {quickViews.map((quick, index) => (
          <button
            key={quick}
            type="button"
            aria-label={quick}
            aria-describedby={countId + index}
            aria-pressed={view === quick}
            className="flex min-h-10 w-full items-center justify-between rounded-md px-2 font-medium hover:bg-hover aria-pressed:bg-selection aria-pressed:text-link"
            onClick={(event) => apply(event.currentTarget, { ...filters, view: quick })}
          >
            {quick}
            <span id={countId + index} className="text-xs tabular-nums">
              {counts[quick]}{" "}
              <span className="sr-only">{counts[quick] === 1 ? "work item" : "work items"}</span>
            </span>
          </button>
        ))}
      </fieldset>
      <h2 className="mt-3 px-2 font-semibold">Saved views</h2>
      <p className="mb-2 px-2 text-xs text-muted">
        Available until you leave this product or reload. Views use the current scope.
      </p>
      {saved.map(({ name: label, selection }) => (
        <div key={label} className="flex items-center gap-1">
          <button
            type="button"
            aria-pressed={current === label}
            className="min-w-0 flex-1 rounded-md px-2 py-1 text-left wrap-anywhere hover:bg-hover aria-pressed:bg-selection aria-pressed:text-link"
            onClick={(event) => apply(event.currentTarget, { ...filters, ...selection })}
          >
            <strong className="block font-medium">{label}</strong>
            <span className="text-xs text-muted">{describe(selection)}</span>
          </button>
          <button
            type="button"
            aria-label={"Remove saved view " + label}
            className="grid size-9 place-items-center rounded-lg text-muted hover:bg-hover"
            onClick={(event) =>
              apply(event.currentTarget, {
                ...filters,
                saved: saved.filter((entry) => entry.name !== label),
              })
            }
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>
      ))}
      {!current && (
        <form
          className="mt-3 border-t border-divider px-2 pt-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (!name || taken) return;
            const selection = { text: text.trim(), view, progress };
            apply(event.currentTarget, { ...filters, saved: [...saved, { name, selection }] });
          }}
        >
          <p className="mb-2 text-xs wrap-anywhere text-muted">
            Current filters · {describe(filters)}
          </p>
          <TextField
            label="View name"
            value={draft}
            maxLength={60}
            onChange={setDraft}
            error={taken ? "Choose a different name." : undefined}
          />
          <Button
            type="submit"
            disabled={!name || taken}
            className="mt-2 min-h-9 rounded-md bg-badge px-3 font-semibold text-link hover:bg-hover disabled:opacity-50"
          >
            Save view
          </Button>
        </form>
      )}
    </>
  );
}

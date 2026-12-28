import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Search, X } from "@/core/icons";
import { IconButton } from "@/core/ui/IconButton";
import { useRouteQuery } from "@/core/query/query";
import { treeQuery } from "../lib/tree-query";
import { useProductCommand } from "../hooks/use-product-command";
import {
  indexProductWork,
  matchCommands,
  type CommandSource,
  type ProductCommand,
} from "../lib/product-commands";

type PaletteProps = { tree: CommandSource; choose: (command: ProductCommand) => void };

function commandKey(command: ProductCommand) {
  return "item" in command ? command.item.id : (command.view ?? "overview");
}

function plainKey(event: KeyboardEvent) {
  return !event.isComposing && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
}

function SearchDialog({ tree, choose, dismiss }: PaletteProps & { dismiss: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useId();
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const work = useMemo(() => indexProductWork(tree), [tree]);
  const matches = useMemo(() => matchCommands(work, query), [work, query]);
  const results = matches.slice(0, 50);
  const current = Math.min(index, results.length - 1);
  const selected = results.at(current);
  const active = selected ? list + "-" + commandKey(selected) : undefined;

  useLayoutEffect(() => {
    const element = dialog.current;
    const origin = document.activeElement;
    element?.showModal();
    input.current?.focus();
    return () => {
      element?.close();
      if (origin instanceof HTMLElement && origin.isConnected)
        origin.focus({ preventScroll: true });
    };
  }, []);
  useLayoutEffect(() => {
    if (active) document.getElementById(active)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  return (
    <dialog
      ref={dialog}
      aria-label="Search and commands"
      className="mx-auto mt-[10dvh] w-[calc(100%-1.5rem)] max-w-xl rounded-xl border border-divider bg-raised text-sm text-foreground shadow-xl backdrop:bg-scrim"
      onCancel={dismiss}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.nativeEvent.isComposing) {
          event.preventDefault();
          event.stopPropagation();
          dismiss();
        }
      }}
    >
      <div className="flex items-center gap-3 border-b border-divider p-3">
        <input
          ref={input}
          role="combobox"
          aria-label="Search work and commands"
          aria-autocomplete="list"
          aria-expanded="true"
          aria-controls={list}
          aria-activedescendant={active}
          autoComplete="off"
          placeholder="Search title, reference, feature or view…"
          className="min-h-10 min-w-0 flex-1 rounded-md bg-inset px-3 text-base placeholder:text-muted sm:text-sm"
          value={query}
          onChange={(event) => {
            const options = document.getElementById(list);
            if (options) options.scrollTop = 0;
            setIndex(0);
            setQuery(event.target.value);
          }}
          onKeyDown={(event) => {
            if (!plainKey(event.nativeEvent)) return;
            if (event.key === "Enter") {
              event.preventDefault();
              if (selected) choose(selected);
            } else if (selected && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
              event.preventDefault();
              const delta = event.key === "ArrowUp" ? -1 : 1;
              setIndex((current + delta + results.length) % results.length);
            }
          }}
        />
        <IconButton label="Close search" onPress={dismiss}>
          <X size={18} aria-hidden="true" />
        </IconButton>
      </div>
      <div
        id={list}
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- A native select takes focus away from the editable combobox.
        role="listbox"
        aria-label="Results"
        className="max-h-[55dvh] overflow-y-auto overscroll-contain p-2 empty:p-0"
      >
        {results.map((result, position) => (
          <button
            key={commandKey(result)}
            type="button"
            // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- Native options require a select or datalist.
            role="option"
            id={list + "-" + commandKey(result)}
            tabIndex={-1}
            aria-selected={current === position}
            className="flex min-h-11 w-full items-center gap-3 rounded-md px-3 py-2 text-left hover:bg-hover aria-selected:bg-selection aria-selected:text-selection-ink"
            onClick={() => choose(result)}
          >
            <result.Icon size={16} aria-hidden="true" className="shrink-0" />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{result.title}</span>
              {"feature" in result && (
                <span className="metadata block truncate">{result.feature}</span>
              )}
            </span>
            {"code" in result && (
              <span className="identifier max-w-2/5 wrap-anywhere">{result.code}</span>
            )}
          </button>
        ))}
      </div>
      <output className="metadata block px-4 py-3 empty:hidden">
        {!matches.length
          ? "No matches. Try a PBI reference, title, feature or view."
          : matches.length > results.length
            ? "Showing the first 50 matches. Refine your search to see others."
            : null}
      </output>
      <p className="metadata flex gap-4 border-t border-divider px-4 py-3">
        <span>↑ ↓ Navigate</span>
        <span>Enter Open</span>
        <span>Esc Close</span>
      </p>
    </dialog>
  );
}

function isShortcut(event: KeyboardEvent) {
  if (
    event.defaultPrevented ||
    event.isComposing ||
    event.repeat ||
    event.ctrlKey === event.metaKey ||
    event.altKey ||
    event.shiftKey ||
    event.key.toLowerCase() !== "k"
  )
    return false;
  if (
    event.target instanceof Element &&
    event.target.closest(
      'input, textarea, select, [contenteditable], [role="textbox"], [role="combobox"]',
    )
  )
    return false;
  return !document.querySelector("dialog:modal, :popover-open");
}

export function CommandPalette({ tree, choose }: PaletteProps) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    function keydown(event: KeyboardEvent) {
      if (!isShortcut(event)) return;
      event.preventDefault();
      setVisible(true);
    }
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, []);
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label="Find work and commands"
        aria-keyshortcuts="Control+k Meta+k"
        className="ml-1 flex min-h-11 w-8 shrink-0 items-center justify-center gap-2 rounded-lg text-link hover:bg-hover sm:ml-3 sm:w-auto sm:px-2"
        onClick={() => setVisible(true)}
      >
        <Search size={17} aria-hidden="true" />
        <span className="hidden sm:inline">Find</span>
        <kbd
          aria-hidden="true"
          className="hidden rounded border border-divider px-1.5 text-xs text-muted md:inline lg:max-xl:hidden"
        >
          {/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘ K" : "Ctrl K"}
        </kbd>
      </button>
      {visible && (
        <SearchDialog
          tree={tree}
          dismiss={() => setVisible(false)}
          choose={(command) => {
            setVisible(false);
            choose(command);
          }}
        />
      )}
    </>
  );
}

export function ProductCommandPalette({
  accountId,
  workspaceId,
  productId,
}: {
  accountId: string;
  workspaceId: string;
  productId: string;
}) {
  const tree = useRouteQuery(treeQuery(accountId, workspaceId, productId));
  const { open } = useProductCommand();
  return <CommandPalette tree={tree} choose={open} />;
}

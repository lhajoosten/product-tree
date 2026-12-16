import { useBlocker } from "@tanstack/react-router";
import { useRef, useEffect } from "react";

// Opening a form can replace a long summary below the fold.
export function useEditorFocus(dirty: boolean) {
  useBlocker({
    disabled: !dirty,
    enableBeforeUnload: dirty,
    shouldBlockFn: () => !window.confirm("Discard unsaved edits and leave this item?"),
  });
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const element = form.current;
    element?.scrollIntoView({ block: "start" });
    element?.querySelector<HTMLElement>("input,textarea")?.focus({ preventScroll: true });
  }, []);
  return form;
}

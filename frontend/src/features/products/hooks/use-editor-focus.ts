import { useBlocker } from "@tanstack/react-router";
import { useRef, useEffect, useLayoutEffect, type RefObject } from "react";

// Opening a form can replace a long summary below the fold.
export function useEditorFocus(
  dirty: boolean,
  stateRef?: RefObject<"dirty" | "busy" | undefined>,
  busy = false,
) {
  useLayoutEffect(() => {
    if (!stateRef) return undefined;
    stateRef.current = busy ? "busy" : dirty ? "dirty" : undefined;
    return () => {
      stateRef.current = undefined;
    };
  }, [stateRef, busy, dirty]);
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

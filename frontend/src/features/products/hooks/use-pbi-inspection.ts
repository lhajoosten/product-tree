import { useWorkSelection } from "./use-work-selection";
import { findRow } from "./use-restore-row";
import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { Draft } from "@/api/generated/types.gen";

export function usePbiInspection(
  items: Draft[],
  all?: Draft[],
  list?: RefObject<HTMLElement | null>,
) {
  type Selection = { id: string; opener: HTMLButtonElement };
  const work = useWorkSelection();
  const [selection, setSelection] = useState<Selection>();
  const restore = useRef<Selection | undefined>(undefined);
  useLayoutEffect(() => {
    // A status change can remount a card in another lane. Wait for a modal
    // inspector to close before focusing its replacement.
    const target = restore.current;
    if (selection || !target) return;
    restore.current = undefined;
    if (target.opener.isConnected) target.opener.focus({ preventScroll: true });
    else {
      const row = list?.current && findRow(list.current, target.id);
      if (row) row.focus();
      else document.querySelector<HTMLElement>("[data-product-body] h1")?.focus();
    }
  }, [selection, list]);
  // Closing this inspector or selecting a row does not go through the router.
  const goalState = useRef<"dirty" | "busy" | undefined>(undefined);
  function canLeave() {
    if (goalState.current === "busy") return false;
    return !goalState.current || window.confirm("Discard unsaved goal edits?");
  }
  function select(next: Selection) {
    if (next.id === selection?.id || !canLeave()) return;
    work.select(next.id);
    setSelection(next);
  }
  if (!selection) return { select };
  // Resolve the current row again after a priority save refreshes the snapshot.
  const index = items.findIndex((item) => item.id === selection.id);
  // A planning write can remove the selected row from its filter, including
  // during optimistic updates. Keep the inspector and any rejection visible.
  const item = index < 0 ? all?.find((row) => row.id === selection.id) : items[index];
  if (!item) {
    setSelection(undefined);
    return { select };
  }
  function dismiss() {
    if (!canLeave()) return false;
    restore.current = selection;
    setSelection(undefined);
    return true;
  }
  return { select, inspection: { item, goalState, position: index + 1, onDismiss: dismiss } };
}

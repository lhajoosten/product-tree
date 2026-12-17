import { useRef, useState } from "react";
import type { Draft } from "@/api/generated/types.gen";

export function usePbiInspection(items: Draft[], all?: Draft[]) {
  type Selection = { id: string; opener: HTMLButtonElement };
  const [selection, setSelection] = useState<Selection>();
  // Closing this inspector or selecting a row does not go through the router.
  const goalState = useRef<"dirty" | "busy" | undefined>(undefined);
  function canLeave() {
    if (goalState.current === "busy") return false;
    return !goalState.current || window.confirm("Discard unsaved goal edits?");
  }
  function select(next: Selection) {
    if (next.id !== selection?.id && canLeave()) setSelection(next);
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
    if (selection?.opener.isConnected) selection.opener.focus({ preventScroll: true });
    else document.querySelector<HTMLElement>("[data-product-body] h1")?.focus();
    setSelection(undefined);
    return true;
  }
  return { select, inspection: { item, goalState, position: index + 1, onDismiss: dismiss } };
}

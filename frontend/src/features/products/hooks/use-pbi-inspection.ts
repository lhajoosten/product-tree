import { useState } from "react";
import type { Draft } from "@/api/generated/types.gen";

export function usePbiInspection(items: Draft[], all?: Draft[]) {
  const [selection, select] = useState<{ id: string; opener: HTMLButtonElement }>();
  if (!selection) return { select };
  // Resolve the current row again after a priority save refreshes the snapshot.
  const index = items.findIndex((item) => item.id === selection.id);
  // A planning write can remove the selected row from its filter, including
  // during optimistic updates. Keep the inspector and any rejection visible.
  const item = index < 0 ? all?.find((row) => row.id === selection.id) : items[index];
  if (!item) {
    select(undefined);
    return { select };
  }
  function dismiss() {
    if (selection?.opener.isConnected) selection.opener.focus({ preventScroll: true });
    else document.querySelector<HTMLElement>("[data-product-body] h1")?.focus();
    select(undefined);
  }
  return { select, inspection: { item, position: index + 1, onDismiss: dismiss } };
}

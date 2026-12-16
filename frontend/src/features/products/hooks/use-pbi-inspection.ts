import { useState } from "react";
import type { Draft } from "../../../api/generated/types.gen";

export function usePbiInspection(items: Draft[]) {
  const [selection, select] = useState<{ id: string; opener: HTMLButtonElement }>();
  if (!selection) return { select };
  // Resolve the current row again after a priority save refreshes the snapshot.
  const index = items.findIndex((item) => item.id === selection.id);
  if (index === -1) {
    select(undefined);
    return { select };
  }
  function dismiss() {
    selection?.opener.focus({ preventScroll: true });
    select(undefined);
  }
  return { select, inspection: { item: items[index], position: index + 1, onDismiss: dismiss } };
}

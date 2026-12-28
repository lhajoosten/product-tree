import { useState } from "react";
import type { Draft } from "@/api/generated/types.gen";
import type { WorkSelection } from "../lib/work-selection";

// The URL describes the active branch. Inspecting a row inside that branch
// changes only the product-local highlight. The inspector owns its own lifetime.
export function useProductSelection(
  items: Pick<Draft, "id">[],
  routeItem: string | undefined,
  inList: boolean,
): WorkSelection {
  const anchor = routeItem && (inList ? "scope/" : "detail/") + routeItem;
  const [selection, set] = useState({ anchor, id: routeItem });
  const candidate = anchor !== selection.anchor ? (routeItem ?? selection.id) : selection.id;
  const id = candidate && items.some((item) => item.id === candidate) ? candidate : undefined;
  if (anchor !== selection.anchor || id !== selection.id) set({ anchor, id });
  return {
    id,
    select: (next) => set({ anchor, id: next }),
    clear: () => set({ anchor, id: undefined }),
  };
}

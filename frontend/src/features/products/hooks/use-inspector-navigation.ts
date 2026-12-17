import { itemScope } from "../lib/hierarchy";
import { useInspectorDialog } from "./use-inspector-dialog";
import { useListOrigin } from "./use-list-origin";
import { useNavigate } from "@tanstack/react-router";
import type { Draft } from "@/api/generated/types.gen";

export function useInspectorNavigation({
  item,
  byProduct,
  onDismiss,
}: {
  item: Draft;
  byProduct: boolean;
  onDismiss: () => void;
}) {
  const dialog = useInspectorDialog(onDismiss);
  const navigate = useNavigate({ from: "/workspaces/$workspaceId/products/$productId" });
  const { remember } = useListOrigin();
  const itemKey = itemScope(byProduct, item.release_id) + "/pbi/" + item.id;
  function openFull() {
    remember(item.id, dialog.current?.closest("[data-product-content]")?.scrollTop ?? 0);

    void navigate({
      search: ({ sprint, planning, board }) => ({ sprint, planning, board }),
      hash: itemKey,
    });
  }
  return { dialog, itemKey, openFull };
}

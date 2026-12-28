import { createElement, useState } from "react";
import type { Draft, TreeSnapshot, WorkspaceSummary } from "@/api/generated/types.gen";
import { BatchControls, BatchTrigger, SelectPbi } from "../components/BatchPlanning";

type Props = {
  accountId: string;
  workspace: WorkspaceSummary;
  productId: string;
  tree: TreeSnapshot;
  items: Draft[];
  scopeKey: string;
  busy: boolean;
};

export function useBatchPlanning(props: Props) {
  const { accountId, workspace, productId, items, scopeKey, busy } = props;
  const editable = workspace.role !== "viewer" && !!scopeKey;
  const scope = JSON.stringify([accountId, workspace.id, productId, scopeKey]);
  const [selection, setSelection] = useState<{ scope: string; ids: Set<string> }>();
  const selected =
    selection && editable && selection.scope === scope
      ? items.filter((item) => selection.ids.has(item.id))
      : [];
  // A filtered-out PBI must not silently rejoin the batch when filters clear.
  if (selection && (!editable || selection.scope !== scope)) setSelection(undefined);
  else if (selection && selection.ids.size !== selected.length)
    setSelection({ scope, ids: new Set(selected.map((item) => item.id)) });

  const active = editable && selection?.scope === scope;
  const close = () => setSelection(undefined);
  return {
    trigger:
      editable &&
      createElement(BatchTrigger, {
        key: "trigger-" + scope,
        empty: !items.length && !active,
        active,
        busy,
        toggle: active ? close : () => setSelection({ scope, ids: new Set() }),
      }),
    controls:
      active &&
      createElement(BatchControls, {
        ...props,
        key: scope,
        selected,
        close,
      }),
    checkbox: (item: Draft) => {
      return (
        active &&
        createElement(SelectPbi, {
          name: item.name,
          checked: selection.ids.has(item.id),
          busy,
          toggle(checked) {
            const ids = new Set(selection.ids);
            if (checked) ids.add(item.id);
            else ids.delete(item.id);
            setSelection({ scope, ids });
          },
        })
      );
    },
  };
}

import { execution } from "@/features/products/lib/execution";
import { useAppMutation } from "@/core/query/query";
import { saveSpecification, type DraftEdit, type DraftPath } from "@/api/specification";
import { useTreeWrite } from "./use-tree-write";
import { specification } from "@/features/products/lib/specification-query";

export function useDraftSave(accountId: string, path: DraftPath, task: boolean) {
  const tree = useTreeWrite(accountId, path.workspace_id, path.product_id);
  const key = specification(accountId, path).queryKey;
  return useAppMutation({
    ...(task ? tree : { mutationKey: tree.mutationKey }),
    invalidate: [{ queryKey: execution(accountId, path).queryKey, exact: true }],
    mutationFn: (edit: DraftEdit) => saveSpecification(path, edit),
    onSuccess: async (saved, _, __, { client }) => {
      await client.cancelQueries({ queryKey: key, exact: true });
      // A previous session may have been cleared while the request was in flight.
      if (client.getQueryState(key))
        client.setQueryData(key, (current) =>
          current && current.revision > saved.revision ? undefined : saved,
        );
    },
    meta: { toast: { success: task ? "Task saved." : "Specification saved." } },
  });
}

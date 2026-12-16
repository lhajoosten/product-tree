import { defineQuery, productKey, useAppMutation, useAppQuery } from "../api/query";
import {
  readSpecification,
  saveSpecification,
  type DraftEdit,
  type DraftPath,
} from "../api/specification";
import { useTreeWrite } from "./treeQuery";

function specification(accountId: string, path: DraftPath) {
  const { workspace_id, product_id, pbi_id } = path;
  return defineQuery(
    [...productKey(accountId, workspace_id, product_id), "specification", pbi_id],
    (signal) => readSpecification(path, signal),
    Infinity,
  );
}

export function useSpecification(accountId: string, path: DraftPath) {
  // Reopen against the server after leaving a PBI. Keep the reviewed revision stable while editing.
  return useAppQuery({ ...specification(accountId, path), gcTime: 0 });
}

export function useSaveDraft(accountId: string, path: DraftPath, task: boolean) {
  const tree = useTreeWrite(accountId, path.workspace_id, path.product_id);
  const key = specification(accountId, path).queryKey;
  return useAppMutation({
    ...(task ? tree : { mutationKey: tree.mutationKey }),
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

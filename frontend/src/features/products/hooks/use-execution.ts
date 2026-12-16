import { useAppMutation, useAppQuery } from "../../../core/query/query";
import { changeExecution } from "../../../api/execution";
import type { ExecutionEdit } from "../../../api/generated/types.gen";
import type { DraftPath } from "../../../api/specification";
import { execution } from "../lib/execution";
import { useTreeWrite } from "./use-tree-write";

export function useExecution(accountId: string, path: DraftPath) {
  const options = execution(accountId, path);
  const query = useAppQuery({ ...options, gcTime: 0 });
  const tree = useTreeWrite(accountId, path.workspace_id, path.product_id);
  const mutation = useAppMutation({
    ...tree,
    mutationFn: (edit: ExecutionEdit) => changeExecution(path, edit),
    onSuccess: async (saved, _, __, { client }) => {
      const key = options.queryKey;
      await client.cancelQueries({ queryKey: key, exact: true });
      if (client.getQueryState(key))
        client.setQueryData(key, (current) =>
          current &&
          (current.version > saved.version || current.spec_revision > saved.spec_revision)
            ? undefined
            : saved,
        );
    },
    onError: async (_, __, ___, { client }) => {
      await client.invalidateQueries({ queryKey: options.queryKey, exact: true });
    },
    meta: { toast: { success: "Work updated." } },
  });
  return { query, mutation };
}

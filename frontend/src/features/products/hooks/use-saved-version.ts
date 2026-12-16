import { useQueryClient } from "@tanstack/react-query";
import { defineQuery, useAppQuery } from "@/core/query/query";
import { readSpecification, type DraftPath } from "@/api/specification";
import { specification } from "../lib/specification-query";
import { treeQuery } from "../lib/tree-query";

export function useSavedVersion(accountId: string, path: DraftPath) {
  const client = useQueryClient();
  const key = specification(accountId, path).queryKey;
  // Keep comparison reads separate so a failed read cannot unmount the editor.
  const review = useAppQuery(
    { ...defineQuery([...key, "review"], (signal) => readSpecification(path, signal)), gcTime: 0 },
    false,
  );
  function accept() {
    const saved = review.data;
    if (!saved) return;
    client.setQueryData(key, (current) =>
      current && current.revision < saved.revision ? saved : undefined,
    );
    const tree = treeQuery(accountId, path.workspace_id, path.product_id);
    void client.invalidateQueries({ queryKey: tree.options.queryKey, exact: true });
  }
  return { review, accept };
}

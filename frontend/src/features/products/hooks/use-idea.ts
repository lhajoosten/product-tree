import { history } from "@/api/ideas";
import { defineQuery, productKey, useAppQuery } from "@/core/query/query";
export function useIdea(
  account: string,
  workspace_id: string,
  product_id: string,
  idea_id: string,
) {
  const key = [...productKey(account, workspace_id, product_id), "idea", idea_id];
  return useAppQuery({
    ...defineQuery(key, (signal) => history({ workspace_id, product_id, idea_id }, signal)),
    gcTime: 0,
  });
}

import { useAppQuery } from "../../api/query";
import { type DraftPath } from "../../api/specification";
import { specification } from "../lib/specification-query";

export function useSpecification(accountId: string, path: DraftPath) {
  // Reopen against the server after leaving a PBI. Keep the reviewed revision stable while editing.
  return useAppQuery({ ...specification(accountId, path), gcTime: 0 });
}

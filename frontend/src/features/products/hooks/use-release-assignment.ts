import type { ReleaseAssignment } from "@/api/generated/types.gen";
import { useAppMutation } from "@/core/query/query";
import { reschedulePbi } from "@/api/tree";
import { useTreeWrite } from "./use-tree-write";

export function useReleaseAssignment(accountId: string, workspace: string, product: string) {
  return useAppMutation({
    ...useTreeWrite(accountId, workspace, product),
    mutationFn: ({ id, body }: { id: string; body: ReleaseAssignment }) =>
      reschedulePbi(workspace, product, id, body),
    meta: { toast: { success: "Release assignment saved." } },
  });
}

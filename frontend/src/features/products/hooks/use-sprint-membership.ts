import type { SprintPlan } from "@/api/generated/types.gen";
import { useAppMutation, writeQuery } from "@/core/query/query";
import { assignSprint, transferSprint } from "@/api/tree";
import { useTreeWrite } from "./use-tree-write";

type Membership = { id: string; sprint: string; included: boolean };

export type SprintChange = Membership | { id: string; sprint: string; source: string };

function preview<T extends SprintPlan>(
  sprints: T[] | undefined,
  { id, sprint, included }: Membership,
) {
  const plans = sprints ?? [];
  if (included && plans.some((plan) => plan.pbi_ids.includes(id))) return plans;
  return plans.map((plan) =>
    plan.id !== sprint
      ? plan
      : {
          ...plan,
          pbi_ids: included ? [...plan.pbi_ids, id] : plan.pbi_ids.filter((pbi) => pbi !== id),
        },
  );
}

export function useSprintMembership(accountId: string, workspace: string, product: string) {
  const tree = useTreeWrite(accountId, workspace, product);
  return useAppMutation({
    ...tree,
    mutationFn: (change: SprintChange) =>
      "source" in change
        ? transferSprint(workspace, product, change.id, {
            source_id: change.source,
            destination_id: change.sprint,
          })
        : assignSprint(workspace, product, change.id, {
            sprint_id: change.sprint,
            included: change.included,
          }),
    optimistic: (change) =>
      "source" in change
        ? []
        : [
            writeQuery(tree.refreshKey, (old) => ({
              ...old,
              sprints: preview(old.sprints, change),
            })),
          ],
    meta: {
      toast: {
        success: (_, change) =>
          "source" in change
            ? "PBI moved to sprint."
            : change.included
              ? "PBI added to sprint."
              : "PBI removed from sprint.",
      },
    },
  });
}

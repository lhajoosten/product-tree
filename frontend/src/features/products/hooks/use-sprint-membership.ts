import type { TreeSnapshot } from "../../../api/generated/types.gen";
import { useAppMutation, writeQuery } from "../../../core/query/query";
import { assignSprint } from "../../../api/tree";
import { useTreeWrite } from "./use-tree-write";

type Membership = { id: string; sprint: string; included: boolean };

function preview(sprints: TreeSnapshot["sprints"], { id, sprint, included }: Membership) {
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
    mutationFn: ({ id, sprint, included }: Membership) =>
      assignSprint(workspace, product, id, { sprint_id: sprint, included }),
    optimistic: (change) => [
      writeQuery(tree.refreshKey, (old) => ({ ...old, sprints: preview(old.sprints, change) })),
    ],
    meta: {
      toast: {
        success: (_, { included }) =>
          included ? "PBI added to sprint." : "PBI removed from sprint.",
      },
    },
  });
}

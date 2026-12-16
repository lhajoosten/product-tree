import type { Draft, ReleaseAssignment, TreeSnapshot } from "../api/generated/types.gen";
import { useAppMutation, writeQuery } from "../api/query";
import { assignSprint, createSprint, estimatePbi, reschedulePbi } from "../api/tree";
import { useTreeWrite } from "./treeQuery";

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

export function useNewSprint(accountId: string, workspace: string, product: string) {
  return useAppMutation({
    ...useTreeWrite(accountId, workspace, product),
    mutationFn: (name: string) => createSprint(workspace, product, name),
    meta: { toast: { success: "Sprint created." } },
  });
}

export function useReleaseAssignment(
  accountId: string,
  workspace: string,
  product: string,
  id: string,
) {
  return useAppMutation({
    ...useTreeWrite(accountId, workspace, product),
    mutationFn: (body: ReleaseAssignment) => reschedulePbi(workspace, product, id, body),
    meta: { toast: { success: "Release assignment saved." } },
  });
}

export function useEstimate(accountId: string, workspace: string, product: string, item: Draft) {
  return useAppMutation({
    ...useTreeWrite(accountId, workspace, product),
    mutationFn: (minutes: number | null) => estimatePbi(workspace, product, item, minutes),
    meta: { toast: { success: "Estimate saved." } },
  });
}

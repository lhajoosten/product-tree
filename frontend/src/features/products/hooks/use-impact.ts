import { defineQuery, useAppQuery } from "@/core/query/query";
import type { MoveScope } from "../lib/moving";
import { retirementPath } from "../lib/retirement";
import { reviewImpact } from "@/api/retirement";
import type { RetirementTarget } from "@/api/generated/types.gen";
export function useImpact(scope: MoveScope, target: RetirementTarget) {
  const { key, path } = retirementPath(scope);
  return useAppQuery({
    ...defineQuery(
      [...key, "impact", target],
      (signal) => reviewImpact(path, target, signal),
      Infinity,
    ),
    gcTime: 0,
  });
}

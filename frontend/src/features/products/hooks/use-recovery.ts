import { defineQuery, useAppQuery } from "@/core/query/query";
import type { MoveScope } from "../lib/moving";
import { retirementPath } from "../lib/retirement";
import { recovery } from "@/api/retirement";
export function useRecovery(scope: MoveScope) {
  const { key, path } = retirementPath(scope);
  return useAppQuery({
    ...defineQuery([...key, "recovery"], (signal) => recovery(path, signal)),
    gcTime: 0,
  });
}

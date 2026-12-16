import { defineQuery, useAppQuery } from "@/core/query/query";
import { readPolicy, type PolicyPath } from "@/api/policy";
import { policyKey } from "@/features/products/lib/policy-key";

export function usePolicy(account: string, path: PolicyPath) {
  return useAppQuery(
    defineQuery(policyKey(account, path), (signal) => readPolicy(path, signal)),
    false,
  );
}

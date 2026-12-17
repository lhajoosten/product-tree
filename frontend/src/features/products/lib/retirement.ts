import { createContext } from "react";
import type { RetirementTarget } from "@/api/generated/types.gen";
export type RetirementAction =
  | { target: RetirementTarget; state: "archived" | "trashed" }
  | "recovery";
export const CanRetireProduct = createContext(false);
export const Retiring = createContext<((action: RetirementAction) => void) | undefined>(undefined);
import { productKey } from "@/core/query/query";
import type { MoveScope } from "./moving";
export function retirementPath({ accountId, workspaceId, productId }: MoveScope) {
  return {
    key: productKey(accountId, workspaceId, productId),
    path: { workspace_id: workspaceId, product_id: productId },
  };
}

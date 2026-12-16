import { z } from "zod";
import { requireSuccess } from "./failure";

import {
  myRolesApiWorkspacesWorkspaceIdProductsProductIdRolesMeGet as mine,
  listGrantsApiWorkspacesWorkspaceIdProductsProductIdRolesGet as grants,
  grantRoleApiWorkspacesWorkspaceIdProductsProductIdRolesMemberIdRolePut as assign,
  revokeRoleApiWorkspacesWorkspaceIdProductsProductIdRolesMemberIdRoleDelete as revoke,
} from "./generated/sdk.gen";
import type { ProductRole } from "./generated/types.gen";
import { zAssignment, zProductRole } from "./generated/zod.gen";

type ProductPath = { workspace_id: string; product_id: string };

export async function readRoles(path: ProductPath, owner: boolean, signal: AbortSignal) {
  if (!owner) {
    const result = await mine({ path, signal });
    requireSuccess(result);
    return { kind: "personal" as const, roles: z.array(zProductRole).parse(result.data) };
  }
  const result = await grants({ path, signal });
  requireSuccess(result);
  return { kind: "directory" as const, rows: z.array(zAssignment).parse(result.data) };
}

export async function changeGrant(
  path: ProductPath,
  member_id: string,
  role: ProductRole,
  grant: boolean,
) {
  const change = grant ? assign : revoke;
  requireSuccess(await change({ path: { ...path, member_id, role } }));
}

import { z } from "zod";
import { requireSuccess } from "./failure";
import { listMembers } from "./identity";
import {
  myRolesApiWorkspacesWorkspaceIdProductsProductIdRolesMeGet as mine,
  listGrantsApiWorkspacesWorkspaceIdProductsProductIdRolesGet as grants,
  grantRoleApiWorkspacesWorkspaceIdProductsProductIdRolesMemberIdRolePut as assign,
  revokeRoleApiWorkspacesWorkspaceIdProductsProductIdRolesMemberIdRoleDelete as revoke,
} from "./generated/sdk.gen";
import type { ProductRole } from "./generated/types.gen";
import { zAssignment, zProductRole } from "./generated/zod.gen";

type ProductPath = { workspace_id: string; product_id: string };

export async function responsibilities(path: ProductPath, owner: boolean) {
  if (!owner) {
    const result = await mine({ path });
    requireSuccess(result);
    return { kind: "personal" as const, roles: z.array(zProductRole).parse(result.data) };
  }
  const [members, result] = await Promise.all([listMembers(path.workspace_id), grants({ path })]);
  requireSuccess(result);
  const rows = z.array(zAssignment).parse(result.data);
  return {
    kind: "directory" as const,
    members: members.map((member) => ({
      ...member,
      assigned: rows.filter((row) => row.member_id === member.id).map((row) => row.role),
    })),
  };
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

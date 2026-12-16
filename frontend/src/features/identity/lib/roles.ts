import type { Role } from "../../../api/generated/types.gen";

export const roles: Record<Role, string> = { viewer: "Viewer", editor: "Editor", owner: "Owner" };
const order: Role[] = ["viewer", "editor", "owner"];
export const roleOptions = order.map((value) => ({ value, label: roles[value] }));

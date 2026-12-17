import { createContext } from "react";
export type WorkKind = "epic" | "feature" | "pbi" | "release" | "sprint";
export type Request = { kind: WorkKind; key?: string };
type Controller = {
  request?: Request;
  open: (kind: WorkKind, key?: string) => void;
  close: () => void;
};
function missing(): never {
  throw new Error("Missing creation provider");
}
export const Creation = createContext<Controller>({ open: missing, close: missing });

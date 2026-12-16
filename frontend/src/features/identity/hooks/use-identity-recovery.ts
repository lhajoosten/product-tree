import { useContext } from "react";
import { recoveryContext } from "../lib/recovery";

export function useIdentityRecovery() {
  return useContext(recoveryContext);
}

import { useContext } from "react";
import { recoveryContext } from "@/features/identity/lib/recovery";

export function useIdentityRecovery() {
  return useContext(recoveryContext);
}

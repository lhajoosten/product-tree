import { useIdentityRecovery } from "./use-identity-recovery";

export function useIdentityDraft(key: string, initial = "") {
  const recovery = useIdentityRecovery();
  if (recovery === null) throw new Error("Identity drafts require an account recovery boundary.");
  return {
    value: recovery.state.fields[key] ?? initial,
    set: (value: string) =>
      value === initial ? recovery.clearField(key) : recovery.updateField(key, value),
    clear: () => recovery.clearField(key),
  };
}

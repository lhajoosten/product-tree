import { useQueryClient } from "@tanstack/react-query";
import { retainAccount } from "@/core/query/query";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import type { DraftState } from "@/features/identity/lib/recovery";
import { empty, recoveryContext } from "@/features/identity/lib/recovery";

export function IdentityRecovery({
  accountId,
  children,
}: {
  accountId: string | null;
  children: ReactNode;
}) {
  const client = useQueryClient();
  useEffect(() => retainAccount(client, accountId), [client, accountId]);
  const [stored, setStored] = useState<DraftState>(empty);
  let state = stored;
  if (accountId !== null && stored.accountId !== accountId) {
    // Reset private draft state before painting a different account's view.
    state = { ...empty, accountId };
    setStored(state);
  }

  return (
    <recoveryContext.Provider
      value={{
        state,
        updateField: (key, value) =>
          setStored((current) => ({ ...current, fields: { ...current.fields, [key]: value } })),
        clearField: (key) =>
          setStored((current) => {
            const fields = { ...current.fields };
            delete fields[key];
            return { ...current, fields };
          }),
        expire: (requestId) => setStored((current) => ({ ...current, expired: true, requestId })),
        resume: () =>
          setStored((current) => ({ ...current, expired: false, requestId: undefined })),
        showAccessFeedback: (accessFeedback) =>
          setStored((current) => ({ ...current, accessFeedback })),
        clear: () => setStored(empty),
      }}
    >
      {children}
    </recoveryContext.Provider>
  );
}

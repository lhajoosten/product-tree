import { useQueryClient } from "@tanstack/react-query";
import { retainAccount } from "../api/query";
import { createContext, useContext, useEffect, useState } from "react";
import type { ReactNode } from "react";

import type { IdentityFeedback } from "./action";

type DraftState = {
  accountId: string | null;
  fields: Record<string, string>;
  expired: boolean;
  requestId?: string;
  accessFeedback?: IdentityFeedback;
};

const empty: DraftState = { accountId: null, fields: {}, expired: false };

type RecoveryContext = {
  state: DraftState;
  updateField: (key: string, value: string) => void;
  clearField: (key: string) => void;
  expire: (requestId?: string) => void;
  resume: () => void;
  showAccessFeedback: (feedback?: IdentityFeedback) => void;
  clear: () => void;
};

const recoveryContext = createContext<RecoveryContext | null>(null);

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

export function useIdentityRecovery() {
  return useContext(recoveryContext);
}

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

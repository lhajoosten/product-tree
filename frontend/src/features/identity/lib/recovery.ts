import { createContext } from "react";
import type { IdentityFeedback } from "./feedback";

export type DraftState = {
  accountId: string | null;
  fields: Record<string, string>;
  expired: boolean;
  requestId?: string;
  accessFeedback?: IdentityFeedback;
};

export const empty: DraftState = { accountId: null, fields: {}, expired: false };

type RecoveryContext = {
  state: DraftState;
  updateField: (key: string, value: string) => void;
  clearField: (key: string) => void;
  expire: (requestId?: string) => void;
  resume: () => void;
  showAccessFeedback: (feedback?: IdentityFeedback) => void;
  clear: () => void;
};

export const recoveryContext = createContext<RecoveryContext | null>(null);

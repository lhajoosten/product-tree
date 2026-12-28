import { createContext } from "react";

export type WorkSelection = {
  id?: string;
  select: (id: string) => void;
  clear: () => void;
};

export const WorkSelectionContext = createContext<WorkSelection | null>(null);

import { createContext } from "react";

// One editor at a time within a PBI page or its inspector.
export const WorkEditing = createContext<((editing: boolean) => void) | undefined>(undefined);

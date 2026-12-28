import { useContext } from "react";
import { WorkSelectionContext } from "../lib/work-selection";

export function useWorkSelection() {
  const selection = useContext(WorkSelectionContext);
  if (!selection) throw new Error("Missing product selection");
  return selection;
}

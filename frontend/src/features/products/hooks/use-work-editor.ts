import { useContext, useLayoutEffect } from "react";
import { WorkEditing } from "../lib/work-editing";

export function useWorkEditor() {
  const report = useContext(WorkEditing);
  useLayoutEffect(() => {
    report?.(true);
    return () => report?.(false);
  }, [report]);
}

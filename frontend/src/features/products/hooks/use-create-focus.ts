import { useEffect, useRef } from "react";
import { useNavigate, useSearch } from "@tanstack/react-router";

// Consume a header shortcut only once the intended control has mounted.
export function useCreateFocus<T extends HTMLElement>(kind: string) {
  const ref = useRef<T>(null);
  const { create } = useSearch({ from: "/workspaces/$workspaceId_/products/$productId" });
  const navigate = useNavigate({ from: "/workspaces/$workspaceId/products/$productId" });
  useEffect(() => {
    if (create !== kind || !ref.current) return;
    const element = ref.current;
    const frame = requestAnimationFrame(() => {
      element.focus();
      element.scrollIntoView({ block: "center" });
      void navigate({
        hash: true,
        search: (previous) => ({ ...previous, create: undefined }),
        replace: true,
        resetScroll: false,
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [create, kind, navigate]);
  return ref;
}

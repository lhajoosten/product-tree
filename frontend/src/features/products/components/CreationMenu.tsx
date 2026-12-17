import { tv } from "tailwind-variants";
import { useContext, useState, type ReactNode } from "react";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { Creation, type Request } from "../lib/creation";

export function CreationProvider({
  children,
  productId,
}: {
  children: ReactNode;
  productId?: string;
}) {
  const [request, set] = useState<Request>();
  const [previous, remember] = useState(productId);
  // Reset only the dialog when leaving a product or losing write access.
  if (previous !== productId) {
    remember(productId);
    set(undefined);
  }
  return (
    <Creation
      value={{ request, open: (kind, key) => set({ kind, key }), close: () => set(undefined) }}
    >
      {children}
    </Creation>
  );
}

export function CreationMenu({ workspaceId }: { workspaceId: string }) {
  const { open } = useContext(Creation);
  const navigate = useNavigate({ from: "/workspaces/$workspaceId/products/$productId" });
  const hash = useRouterState({ select: (s) => s.location.hash });
  const row = tv({ base: "block w-full text-left px-3 py-2 rounded-md hover:bg-hover" });
  return (
    <div className="text-sm">
      {(["pbi", "epic", "feature", "release", "sprint"] as const).map((kind) => (
        <button
          type="button"
          key={kind}
          aria-haspopup="dialog"
          className={row()}
          onClick={(event) => {
            event.currentTarget.closest<HTMLElement>("[popover]")?.hidePopover();
            open(kind);
          }}
        >
          New {kind === "pbi" ? "PBI" : kind}
        </button>
      ))}
      {hash.includes("/pbi/") && (
        <button
          className={row()}
          onClick={(event) => {
            event.currentTarget.closest<HTMLElement>("[popover]")?.hidePopover();
            void navigate({ search: { create: "task" }, hash });
          }}
        >
          Continue to Task
        </button>
      )}
      <Link
        to="/workspaces/$workspaceId"
        params={{ workspaceId }}
        hash="new-product"
        className="block border-t border-divider px-3 pt-3 font-medium text-link"
      >
        New product
      </Link>
    </div>
  );
}

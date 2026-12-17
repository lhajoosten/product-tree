import { Glyph, Check, Layers } from "@/core/icons";
import { productEntry } from "../lib/product-entry";
import { Link } from "@tanstack/react-router";
import { useAppQuery } from "@/core/query/query";
import { productsQuery } from "../lib/product-query";

type Props = { accountId: string; workspaceId: string; productId: string };

export function ProductChoices({
  accountId,
  workspaceId,
  workspaceName,
  productId,
  close,
}: Props & { workspaceName: string; close: () => void }) {
  // A directory cached before an access change must not appear while reopening.
  const directory = useAppQuery({
    ...productsQuery(accountId, workspaceId).options,
    refetchOnMount: "always",
  });
  if (directory.isFetching || directory.isPending) return <output>Loading products…</output>;
  if (directory.isError)
    return (
      <button type="button" className="text-link" onClick={() => void directory.refetch()}>
        Could not load products. Retry
      </button>
    );
  return (
    <>
      <p className="truncate px-2 pb-2 text-xs font-semibold tracking-wide text-muted uppercase">
        {workspaceName}
      </p>
      <ul aria-label="Products">
        {directory.data.map((item) => (
          <li key={item.id}>
            <Link
              onClick={(event) => {
                if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
                event.currentTarget.closest<HTMLElement>("[popover]")?.hidePopover();
                close();
              }}
              to="/workspaces/$workspaceId/products/$productId"
              {...productEntry(accountId, item.id)}
              params={{ workspaceId, productId: item.id }}
              aria-current={item.id === productId ? "page" : undefined}
              className="flex items-center gap-2 rounded-md p-2 hover:bg-hover aria-[current=page]:bg-selection"
            >
              <Glyph icon={item.icon} />
              <span className="min-w-0 flex-1 wrap-anywhere">{item.name}</span>
              {item.id === productId && (
                <Check size={16} aria-hidden="true" className="shrink-0 text-link" />
              )}
            </Link>
          </li>
        ))}
      </ul>
      <Link
        to="/workspaces/$workspaceId"
        params={{ workspaceId }}
        className="mt-1 flex items-center gap-2 border-t border-divider px-2 pt-3 pb-1 hover:text-link"
      >
        <Layers size={16} aria-hidden="true" />
        All products
      </Link>
    </>
  );
}

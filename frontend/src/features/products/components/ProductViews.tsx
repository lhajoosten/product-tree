import { CreationMenu } from "./CreationMenu";
import { productEntry } from "@/features/products/lib/product-entry";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { Box, ChevronDown } from "@/core/icons";
import { Dropdown } from "@/core/ui/Dropdown";
import { useAppQuery, useRouteQuery } from "@/core/query/query";
import { productQuery, productsQuery } from "@/features/products/lib/product-query";

type Props = { accountId: string; workspaceId: string; productId: string };

function ProductChoices({ accountId, workspaceId, productId }: Props) {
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
    <ul aria-label="Products">
      {directory.data.map((item) => (
        <li key={item.id}>
          <Link
            to="/workspaces/$workspaceId/products/$productId"
            {...productEntry(accountId, item.id)}
            params={{ workspaceId, productId: item.id }}
            aria-current={item.id === productId ? "page" : undefined}
            className="block rounded-md p-2 wrap-anywhere hover:bg-hover aria-[current=page]:bg-selection"
          >
            {item.name}
          </Link>
        </li>
      ))}
    </ul>
  );
}

const productRoute = "/workspaces/$workspaceId_/products/$productId";
export function ProductViews({
  accountId,
  workspaceId,
  productId,
  editable,
}: Props & { editable: boolean }) {
  const navigate = useNavigate({ from: "/workspaces/$workspaceId/products/$productId" });
  const { view } = useSearch({ from: productRoute });

  const product = useRouteQuery(productQuery(accountId, workspaceId, productId));
  return (
    <nav
      aria-label="Product views"
      className="flex items-center gap-1 min-w-0 max-lg:row-start-2 max-lg:col-span-full lg:max-w-[50vw] lg:justify-center"
    >
      <div className="min-w-0 max-lg:mr-auto lg:max-w-40">
        <Dropdown
          label={`Switch product, ${product.name}`}
          trigger={
            <>
              <Box aria-hidden="true" className="size-4 shrink-0 text-link" />
              <span className="hidden min-[540px]:block truncate">{product.name}</span>
              <ChevronDown
                aria-hidden="true"
                className="hidden min-[400px]:block size-4 shrink-0"
              />
            </>
          }
          panelClassName="w-[min(22rem,calc(100%-2rem))] top-28 left-4 lg:top-16 lg:left-[calc(50%-18rem)]"
        >
          <ProductChoices accountId={accountId} workspaceId={workspaceId} productId={productId} />
        </Dropdown>
      </div>
      {(
        [
          ["Structure", undefined],
          ["Backlog", "backlog"],
          ["Releases", "releases"],
          ["Sprint", "sprint"],
        ] as const
      ).map(([name, value]) => (
        <button
          key={name}
          className="min-h-11 shrink-0 max-sm:text-xs border-b-2 border-transparent px-1 sm:px-2 text-muted hover:text-action aria-pressed:border-focus aria-pressed:text-selection-ink aria-pressed:font-semibold"
          aria-pressed={view === value}
          onClick={() => {
            if (view === value) return;
            void navigate({
              search: ({ sprint, planning, board }) => ({ view: value, sprint, planning, board }),
              hash: true,
              resetScroll: false,
            });
          }}
        >
          {name}
        </button>
      ))}
      {editable && (
        <Dropdown
          label="Create work"
          trigger={
            <>
              <span aria-hidden="true" className="text-xl text-link">
                +
              </span>
              <span className="hidden sm:inline">Create</span>
            </>
          }
          panelClassName="w-[min(22rem,calc(100%-2rem))] top-28 right-4 lg:top-16 lg:right-[calc(50%-18rem)]"
        >
          <CreationMenu accountId={accountId} workspaceId={workspaceId} product={product} />
        </Dropdown>
      )}
    </nav>
  );
}

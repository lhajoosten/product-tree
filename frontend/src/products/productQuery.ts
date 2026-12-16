import { workspaceKey } from "../identity/workspaceQuery";
import { useQueryClient } from "@tanstack/react-query";
import { productKey, routeQuery, useAppMutation } from "../api/query";
import { createProduct, readProduct, listProducts } from "../api/products";
import type { CardBackground } from "../api/generated/types.gen";

export function productsQuery(account: string, workspace: string) {
  return routeQuery([...workspaceKey(account, workspace), "products"], (signal) =>
    listProducts(workspace, signal),
  );
}

export function productQuery(account: string, workspace: string, product: string) {
  return routeQuery([...productKey(account, workspace, product), "detail"], (signal) =>
    readProduct(workspace, product, signal),
  );
}

export function useCreateProduct(account: string, workspace: string) {
  const client = useQueryClient();
  const { options } = productsQuery(account, workspace);
  const mutation = useAppMutation({
    mutationKey: options.queryKey,
    mutationFn: ({ name, background }: { name: string; background: CardBackground }) =>
      createProduct(workspace, name, background),
    meta: { toast: { success: "Product created." } },
  });
  return {
    ...mutation,
    refresh: async () => {
      // The verification read must start after the ambiguous response.
      await client.cancelQueries({ queryKey: options.queryKey, exact: true });
      return client.fetchQuery({ ...options, staleTime: 0 });
    },
  };
}

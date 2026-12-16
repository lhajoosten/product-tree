import { useQueryClient } from "@tanstack/react-query";
import { useAppMutation } from "@/core/query/query";
import { createProduct } from "@/api/products";
import type { CardBackground } from "@/api/generated/types.gen";
import { productsQuery } from "@/features/products/lib/product-query";

export function useProductCreation(account: string, workspace: string) {
  const client = useQueryClient();
  const { options } = productsQuery(account, workspace);
  const mutation = useAppMutation({
    mutationKey: options.queryKey,
    mutationFn: ({ name, background }: { name: string; background: CardBackground }) =>
      createProduct(workspace, name, background),
    onSettled: () =>
      client.invalidateQueries({ queryKey: options.queryKey, exact: true, refetchType: "none" }),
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

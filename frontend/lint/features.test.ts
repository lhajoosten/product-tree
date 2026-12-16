// @vitest-environment node
import { expect, test } from "vitest";
import { lintFixtures } from "./fixtures.ts";

const hook = "export function useOrderItems() {}";
type Fixture = [path: string, source: string];
const valid: Fixture[] = [
  ["features/orders/hooks/use-order-items.ts", hook],
  ["features/orders/hooks/use-cart.ts", "const useCart = function(){}; export {useCart}"],
  ["features/orders/lib/cases.ts", "const useCases = [1,2]"],
  ["features/orders/hooks/use-api-client.ts", "export const useAPIClient = () => null"],
  [
    "features/orders/components/Order.tsx",
    "export function Order(){ return <div>{useOrderItems()}</div> }",
  ],
  ["features/orders/lib/order.ts", "// function useExample() {}"],
  ["features/orders/hooks/use-order-items.test.tsx", ""],
  ["core/components/Button.tsx", ""],
  ["routes/index.tsx", ""],
  ["api/generated/types.gen.ts", ""],
  ["index.css", ""],
  ["features/orders/assets/card.svg", ""],
];
const invalid: Fixture[] = [
  ["orders/components/Order.tsx", ""],
  ["features/orders/assets/card.tsx", ""],
  ["features/orders/assets/card.css", ""],
  ["features/orders/hooks/use-number.ts", "export const useNumber = 123"],
  ["features/orders/hooks/use-type.ts", "const useType=()=>1; export type {useType}"],
  ["features/orders/hooks/use-cart_items.ts", "export function useCart_items(){}"],
  ["features/orders/Order.tsx", ""],
  ["features/orders/utils/order.ts", ""],
  ["features/orders/components/Order.css", ""],
  ["features/products/components/explorer.css", ""],
  ["features/orders/lib/Order.tsx", ""],
  ["features/orders/hooks/useOrderItems.ts", hook],
  ["features/orders/hooks/use-items.ts", hook],
  ["features/orders/hooks/use-order-items.tsx", hook],
  ["features/orders/hooks/use-private.ts", "function usePrivate(){}"],
  ["features/items/hooks/use-order-items.ts", hook + "; export const useOther=()=>0"],
  ["features/orders/components/Local.tsx", "const useLocal=()=>0"],
  ["features/orders/lib/orders.ts", hook],
  ["features/orders/hooks/use-empty.ts", ""],
  ["features/orders/hooks/use-bar.ts", "export {useBar} from './bar'"],
  ["features/orders/hooks/use-alias.ts", "const useAlias=()=>1; export {useAlias as useBasket}"],
  ["features/orders/components/nested/Order.tsx", ""],
  ["features/orders/assets/card.png", ""],
  ["core/ui/button.scss", ""],
  ["features/orders/hooks/wrong.ts", hook],
];

test("Oxlint enforces feature paths and exported hook names", () => {
  const files = { "main.tsx": "export {}", ...Object.fromEntries([...valid, ...invalid]) };
  const rejected = invalid.map(([path]) => path);
  const reports = lintFixtures(files).filter((d) => d.code.startsWith("design(feature"));
  expect(
    reports.map((d) => (d.filename === "main.tsx" ? d.message.split(":")[0] : d.filename)).sort(),
  ).toEqual(rejected.sort());
  expect(reports.find((d) => d.filename.endsWith("/wrong.ts"))?.message).toContain(
    "use-order-items.ts",
  );
});

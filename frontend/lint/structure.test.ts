// @vitest-environment node
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { violation } from "./structure.ts";

const hook = "export function useOrderItems() {}";
test.each([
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
])("accepts %s", (path, source) => expect(violation(path, () => source)).toBeUndefined());

test.each([
  ["orders/components/Order.tsx", ""],
  ["features/orders/assets/card.tsx", ""],
  ["features/orders/assets/card.css", ""],
  ["features/orders/hooks/use-cart.ts", "export const useCart = 123"],
  ["features/orders/hooks/use-cart.ts", "const useCart=()=>1; export type {useCart}"],
  ["features/orders/hooks/use-cart_items.ts", "export function useCart_items(){}"],
  ["features/orders/Order.tsx", ""],
  ["features/orders/utils/order.ts", ""],
  ["features/orders/components/Order.css", ""],
  ["features/products/components/explorer.css", ""],
  ["features/orders/lib/Order.tsx", ""],
  ["features/orders/hooks/useOrderItems.ts", hook],
  ["features/orders/hooks/use-items.ts", hook],
  ["features/orders/hooks/use-order-items.tsx", hook],
  ["features/orders/hooks/use-order-items.ts", "function useOrderItems(){}"],
  ["features/orders/hooks/use-order-items.ts", hook + "; export const useOther=()=>0"],
  ["features/orders/components/Order.tsx", "const useLocal=()=>0"],
  ["features/orders/lib/orders.ts", hook],
])("rejects %s", (path, source) => expect(violation(path, () => source)).toBeTruthy());

test("the lint command scans new features and reports the expected hook filename", () => {
  const cwd = mkdtempSync(join(tmpdir(), "feature-lint-"));
  try {
    const folder = join(cwd, "src", "features", "orders", "hooks");
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "wrong.ts"), hook);
    const script = fileURLToPath(new URL("./structure.ts", import.meta.url));
    const result = spawnSync(process.execPath, [script], { cwd, encoding: "utf8" });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("wrong.ts");
    expect(result.stderr).toContain("use-order-items.ts");
  } finally {
    rmSync(cwd, { recursive: true });
  }
});

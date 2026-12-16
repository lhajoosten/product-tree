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

const view = "features/orders/components/Order.tsx";
test.each([
  [
    view,
    'const labels={hidden:"Keep this hidden",active:"In progress"}; <div className={root({active:state==="open"})}/>',
  ],
  [view, 'function Panel({className=""}) {return <div className={className}/>}'],
  [view, 'const {panelClassName: panel="p-2"}=props; <Panel panelClassName={panel}/>'],
  [view, '<div className="flex items-center"/>'],
  [
    view,
    'const a = tv({slots:{root:"flex"},variants:{open:{true:{root:"block"}}}}); <div className={a({open}).root()}/>',
  ],
  [view, 'const labels={open:"Open now", closed:"Closed"}; <div className={root({className})}/>'],
  ["core/ui/Input.tsx", 'import {Input} from "react-aria-components"'],
  ["core/icons/index.ts", 'export {Check} from "lucide-react"'],
  ["core/icons/Star.tsx", "<svg><path/></svg>"],
  ["core/form/example.ts", 'import {useForm} from "@tanstack/react-form"'],
  ["core/table/example.ts", 'export type {Column} from "@tanstack/react-table"'],
  ["core/query/test.ts", 'import {useQuery} from "@tanstack/react-query"'],
  ["features/orders/assets/card.svg", "<svg/>"],
])("permits %s with %s", (path, source) => expect(violation(path, () => source)).toBeUndefined());

test.each([
  [view, '<div className={open?"flex":"hidden"}/>'],
  [view, '<div className={open && "flex"}/>'],
  [view, '<div className={base + " flex"}/>'],
  [view, "<div className={`flex ${size}`}/>"],
  [view, '<div className={clsx("flex",{hidden})}/>'],
  [view, 'const styles={active:"flex",other:"hidden"} as const'],
  [view, 'const mountains={sky:"absolute inset-0",peak:"bg-blue-500"}'],
  [view, 'const base="flex items-center"; <div className={base}/>'],
  [view, 'const css=ok?"block":"hidden"; <div className={css}/>'],
  [view, 'const x=require("lucide-react")'],
  [view, 'const classes=clsx(flag && "p-1"); <div className={classes}/>'],
  [view, '<div className={root({className:active?"p-2":"p-3"})}/>'],
  [view, '<Menu panelClassName={highlight && "shadow-lg"}/>'],
  [view, "<svg><path/></svg>"],
  ["core/components/Nav.tsx", 'import {Check} from "lucide-react"'],
  ["routes/index.tsx", 'export * from "react-aria-components"'],
  ["main.tsx", 'export {useTable} from "@tanstack/react-table"'],
  [view, 'import("@tanstack/react-form")'],
  [view, 'import type {Column} from "@tanstack/react-table"'],
  [view, 'import Icon from "lucide-react/icons/check"'],
  ["core/ui/Panel.scss", ""],
])("rejects %s with %s", (path, source) => expect(violation(path, () => source)).toBeTruthy());

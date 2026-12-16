// @vitest-environment node
import { expect, test } from "vitest";
import { lintFixtures } from "./fixtures.ts";
const allowed = {
  "core/icons/Icon.tsx": 'export { X } from "lucide-react"; export const Icon = () => <svg/>;',
  "core/ui/Text.tsx": 'export { Input } from "react-aria-components";',
  "core/form/form.ts": 'export { useForm } from "@tanstack/react-form";',
  "core/table/table.ts": 'export type { Column } from "@tanstack/react-table";',
  "core/query/test.ts": 'export { useQuery } from "@tanstack/react-query";',
  "features/orders/components/Panel.tsx": `
    export const labels = { status:"hidden", description:"flex",other:"bg-blue-500" };
    export const badge = tv({ base: "flex", variants:{open:{true:"block"}} });
    export function Panel({className="",panelClassName: panel="p-2"}) {
      return <div className={className}><span className="flex"/><span className={badge({open:state==="open"})}/>
        <i className={root({className:"px-1",tone:active?"primary":"secondary"})}/>
        <i className={slots.label()}/><i className={props.className}/>
      </div>
    }
  `,
};

const invalid = [
  'import {X} from "lucide-react"',
  'export * from "react-aria-components"',
  'export type { Column } from "@tanstack/react-table"',
  'import("@tanstack/react-form")',
  'import Icon from "lucide-react/icons/check"',
  'require("lucide-react")',
  "<svg><path/></svg>",
  '<div className={open?"flex":"hidden"}/>',
  '<div className={open && "flex"}/>',
  '<div className={base + " flex"}/>',
  "<div className={`flex ${size}`}/>",
  '<div className={clsx("flex",{hidden})}/>',
  '<div className={["flex", size].join(" ")}/>',
  '<div className={root({className:active?"p-2":"p-3"})}/>',
  '<Menu panelClassName={highlight && "shadow-lg"}/>',
  'const colors={primary:"example"}; <div className={colors.primary}/>',
  "<div className={colors[state]}/>",
  'const css=ok?"block":"hidden"; <div className={css}/>',
];

test("Oxlint enforces integration boundaries and checks classes only at use sites", () => {
  const files: Record<string, string> = { ...allowed };

  const paths = invalid.map((source, index) => {
    const path = "features/orders/components/Bad" + index + ".tsx";
    files[path] = source;
    return path;
  });
  files["core/ui/Bad.tsx"] = 'export { X } from "lucide-react"';
  paths.push("core/ui/Bad.tsx");
  const diagnostics = lintFixtures(files);
  const rules = new Set([
    "eslint(no-restricted-imports)",
    "typescript(no-require-imports)",
    "design(icons)",
    "design(variants)",
  ]);
  const reports = diagnostics.filter(({ code }) => rules.has(code)).map(({ filename }) => filename);
  expect(reports.sort()).toEqual(paths.sort());
});

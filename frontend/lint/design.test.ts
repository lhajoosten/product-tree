// @vitest-environment node
import { spawnSync } from "node:child_process";
import { copyFileSync, symlinkSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { z } from "zod";
import { expect, test } from "vitest";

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
  const cwd = mkdtempSync(join(tmpdir(), "design-lint-"));
  try {
    copyFileSync("oxlint.config.ts", join(cwd, "oxlint.config.ts"));
    symlinkSync(resolve("node_modules"), join(cwd, "node_modules"), "junction");
    mkdirSync(join(cwd, "lint"));
    copyFileSync("lint/design.ts", join(cwd, "lint/design.ts"));
    function fixture(path: string, source: string) {
      const file = join(cwd, "src", path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, source);
    }
    for (const [path, source] of Object.entries(allowed)) fixture(path, source);
    const paths = invalid.map((source, index) => {
      const path = "features/orders/components/Bad" + index + ".tsx";
      fixture(path, source);
      return path;
    });
    fixture("core/ui/Bad.tsx", 'export { X } from "lucide-react"');
    paths.push("core/ui/Bad.tsx");
    const result = spawnSync(resolve("node_modules/.bin/oxlint"), ["-f", "json", "src"], {
      cwd,
      encoding: "utf8",
    });
    expect(result.status).toBe(1);
    const { diagnostics } = z
      .object({
        diagnostics: z.array(z.object({ filename: z.string(), code: z.string() })),
      })
      .parse(JSON.parse(result.stdout));
    const rules = new Set([
      "eslint(no-restricted-imports)",
      "typescript(no-require-imports)",
      "design(icons)",
      "design(variants)",
    ]);
    const reports = diagnostics
      .filter(({ code }) => rules.has(code))
      .map(({ filename }) => filename.replaceAll("\\", "/").slice("src/".length));
    expect(reports.sort()).toEqual(paths.sort());
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

import { globSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { parseSync, Visitor } from "vite";
import { presentation } from "./presentation.ts";

const shared = new Set(["api", "assets", "core", "routes", "test"]);
const entrypoints = new Set(["index.css", "routeTree.gen.ts", "layouts.bones.json"]);

function hookFile(name: string) {
  return (
    name
      .replace(/([A-Z]+)([A-Z][a-z])/g, "$1-$2")
      .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
      .toLowerCase() + ".ts"
  );
}

function analyze(path: string, source: string) {
  const { program, errors } = parseSync(path, source);
  if (errors.length) throw new Error(path + " could not be parsed: " + errors[0].message);
  const names: string[] = [];
  const exported = new Set<string>();
  const record = (name: string) => {
    if (/^use[A-Z0-9]/.test(name)) names.push(name);
  };
  new Visitor({
    FunctionDeclaration(node) {
      if (node.id) record(node.id.name);
    },
    VariableDeclarator(node) {
      if (
        node.id.type === "Identifier" &&
        (node.init?.type === "ArrowFunctionExpression" || node.init?.type === "FunctionExpression")
      )
        record(node.id.name);
    },
    ExportNamedDeclaration(node) {
      const declaration = node.declaration;
      if (declaration?.type === "FunctionDeclaration" && declaration.id)
        exported.add(declaration.id.name);
      if (declaration?.type === "VariableDeclaration") {
        for (const { id } of declaration.declarations)
          if (id.type === "Identifier") exported.add(id.name);
      }
      for (const specifier of node.specifiers) {
        if (
          !node.source &&
          node.exportKind === "value" &&
          specifier.exportKind === "value" &&
          specifier.local.type === "Identifier" &&
          specifier.exported.type === "Identifier" &&
          specifier.local.name === specifier.exported.name
        )
          exported.add(specifier.exported.name);
      }
    },
  }).visit(program);
  return { names, exported, problem: presentation(path, program) };
}

// Paths are relative to src.
export function violation(path: string, read: () => string): string | undefined {
  if (entrypoints.has(path)) return undefined;
  if (/\.(css|scss|sass|less)$/i.test(path))
    return "Use Tailwind utilities, variants and slots instead of a component stylesheet.";
  const [root, feature, group, file, ...rest] = path.split("/");
  if (/^features\/[^/]+\/assets\/[^/]+\.svg$/.test(path)) return undefined;
  if (path.startsWith("api/generated/")) return undefined;
  if ((shared.has(root) && feature) || path === "main.tsx")
    return /\.[jt]sx?$/.test(path) ? analyze(path, read()).problem : undefined;
  if (
    root !== "features" ||
    !feature ||
    !file ||
    rest.length ||
    !["components", "hooks", "lib"].includes(group)
  )
    return "Use features/<feature>/{components,hooks,lib,assets}/<file> or place shared code in core/.";
  if (/\.test\.tsx?$/.test(file)) return analyze(path, read()).problem;
  const extension = group === "components" ? ".tsx" : ".ts";
  if (!file.endsWith(extension)) return "Expected a " + extension + " file in " + group + "/.";
  const { names, exported, problem } = analyze(path, read());
  if (problem) return problem;
  if (group !== "hooks") {
    if (names.length) return "Move " + names[0] + " to hooks/" + hookFile(names[0]) + ".";
    return undefined;
  }
  if (names.length !== 1 || !/^use[A-Z][A-Za-z0-9]*$/.test(names[0]) || !exported.has(names[0]))
    return "Declare and export one named useFeature hook per hooks/ file.";
  const expected = hookFile(names[0]);
  return file === expected
    ? undefined
    : "Rename this file to " + expected + " to match " + names[0] + ".";
}

if (import.meta.main) {
  for (const entry of globSync("src/**/*", { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = join(entry.parentPath, entry.name);
    const path = relative("src", file).replaceAll("\\", "/");
    const error = violation(path, () => readFileSync(file, "utf8"));
    if (error) {
      console.error(file + " - " + error);
      process.exitCode = 1;
    }
  }
}

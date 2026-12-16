import { globSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { defineRule } from "@oxlint/plugins";

const src = resolve(import.meta.dirname, "../src");
const sourcePath = (filename: string) => relative(src, filename).replaceAll("\\", "/");
const shared = new Set(["api", "assets", "core", "routes", "test"]);
const entrypoints = new Set(["main.tsx", "index.css", "routeTree.gen.ts", "layouts.bones.json"]);

function hookFile(name: string) {
  return (
    name
      .replace(/([A-Z]+)([A-Z][a-z])/g, "$1-$2")
      .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
      .toLowerCase() + ".ts"
  );
}

function pathError(path: string) {
  if (entrypoints.has(path)) return undefined;
  if (/\.(css|scss|sass|less)$/i.test(path))
    return "Use Tailwind utilities, variants and slots instead of a component stylesheet.";
  const [root, feature, group, file, ...rest] = path.split("/");
  if (/^features\/[^/]+\/assets\/[^/]+\.svg$/.test(path)) return undefined;
  if (shared.has(root) && feature) return undefined;
  if (
    root !== "features" ||
    !feature ||
    !file ||
    rest.length ||
    !["components", "hooks", "lib"].includes(group)
  )
    return "Use features/<feature>/{components,hooks,lib,assets}/<file> or place shared code in core/.";
  if (/\.test\.tsx?$/.test(file)) return undefined;
  const extension = group === "components" ? ".tsx" : ".ts";
  if (!file.endsWith(extension)) return "Expected a " + extension + " file in " + group + "/.";
  return undefined;
}

// Oxlint skips non-script files. Check those paths once on the app entrypoint.
export const featurePaths = defineRule({
  create(context) {
    const path = sourcePath(context.filename);
    return {
      Program(node) {
        const problem = pathError(path);
        if (problem) context.report({ node, message: problem });
        if (path !== "main.tsx") return;
        for (const entry of globSync("**/*", { cwd: src, withFileTypes: true })) {
          if (!entry.isFile() || /\.[jt]sx?$/.test(entry.name)) continue;
          const asset = sourcePath(join(entry.parentPath, entry.name));
          const error = pathError(asset);
          if (error) context.report({ node, message: asset + ": " + error });
        }
      },
    };
  },
});

function hookError(group: string, file: string, names: string[], exported: Set<string>) {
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

export const featureHooks = defineRule({
  create(context) {
    const path = sourcePath(context.filename);
    if (!path.startsWith("features/") || pathError(path) || /\.test\.tsx?$/.test(path)) return {};
    const [, , group, file] = path.split("/");
    const names: string[] = [];
    const exported = new Set<string>();
    const record = (name: string) => {
      if (/^use[A-Z0-9]/.test(name)) names.push(name);
    };
    return {
      FunctionDeclaration(node) {
        if (node.id) record(node.id.name);
      },
      VariableDeclarator(node) {
        if (
          node.id.type === "Identifier" &&
          (node.init?.type === "ArrowFunctionExpression" ||
            node.init?.type === "FunctionExpression")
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
      "Program:exit"(node) {
        const message = hookError(group, file, names, exported);
        if (message) context.report({ node, message });
      },
    };
  },
});

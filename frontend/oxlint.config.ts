import { defineConfig, type OxlintOverride } from "oxlint";

const boundaries = {
  icons: ["lucide-react"],
  ui: ["react-aria", "react-aria-components"],
  form: ["@tanstack/react-form", "@tanstack/form-core"],
  table: ["@tanstack/react-table", "@tanstack/table-core"],
};

function restrictions(owner?: string) {
  return Object.entries(boundaries)
    .filter(([folder]) => folder !== owner)
    .map(([folder, packages]) => ({
      regex: "^(" + packages.join("|") + ")(/|$)",
      message: "Use the integration in core/" + folder + "/.",
    }));
}

export default defineConfig({
  plugins: ["typescript", "react", "react-perf", "jsx-a11y", "import", "vitest"],
  categories: {
    correctness: "error",
    suspicious: "warn",
  },
  ignorePatterns: ["dist", "coverage", "node_modules", "src/routeTree.gen.ts"],
  rules: {
    "react/rules-of-hooks": "error",
    "react/exhaustive-deps": "error",
    "react/react-in-jsx-scope": "off",
    "import/no-unassigned-import": "error",
    "vitest/no-focused-tests": "error",
    "typescript/no-explicit-any": "error",
    "react/no-array-index-key": "error",
    "react/no-danger": "error",
    "import/no-duplicates": "error",
    "react/exhaustive-effect-dependencies": "error",
    "typescript/no-unnecessary-condition": "error",
    "typescript/no-misused-promises": "error",
    "typescript/no-unsafe-assignment": "error",
    "typescript/no-unsafe-call": "error",
    "typescript/no-unsafe-member-access": "error",
    "typescript/no-unsafe-argument": "error",
    "typescript/no-unsafe-return": "error",
    "typescript/ban-ts-comment": "error",
    "typescript/no-require-imports": "error",
    "no-restricted-imports": ["error", { patterns: restrictions() }],
    "design/icons": "error",
    "design/variants": "error",
  },
  jsPlugins: ["./lint/design.ts"],
  overrides: [
    {
      files: ["src/**/*"],
      rules: { "design/feature-paths": "error", "design/feature-hooks": "error" },
    },
    ...Object.keys(boundaries).map<OxlintOverride>((folder) => ({
      files: [`src/core/${folder}/**/*`],
      rules: {
        "no-restricted-imports": ["error", { patterns: restrictions(folder) }],
        "design/icons": folder === "icons" ? "off" : "error",
      },
    })),
  ],
});

import { definePlugin, type Node } from "@oxlint/plugins";
import { featureHooks, featurePaths } from "./features.ts";

// Match only the class value. Variant arguments may themselves depend on state.
const prop = "/^(className|.*ClassName)$/";
const invalid = [
  "ConditionalExpression",
  "LogicalExpression",
  "BinaryExpression",
  "TemplateLiteral[expressions.length>0]",
  "MemberExpression[computed=true]",
  `MemberExpression:not([property.name=${prop}])`,
  `Identifier:not([name=${prop}])`,
  "CallExpression[callee.name=/^(clsx|cn|classNames|classnames|twMerge)$/]",
  'CallExpression[callee.property.name="join"]',
].join(", ");
const value = `:matches(${invalid})`;

export default definePlugin({
  meta: { name: "design" },
  rules: {
    "feature-paths": featurePaths,
    "feature-hooks": featureHooks,
    variants: {
      create(context) {
        const report = (node: Node) =>
          context.report({
            node,
            message: "Use inline utilities, a tv() recipe or slot, or forward a className prop.",
          });
        return {
          [`JSXAttribute[name.name=${prop}] > JSXExpressionContainer > ${value}`]: report,
          [`ObjectExpression > Property[key.name=${prop}] > ${value}.value`]: report,
        };
      },
    },
    icons: {
      create(context) {
        return {
          'JSXOpeningElement[name.name="svg"]'(node: Node) {
            context.report({
              node,
              message: "Use core/icons for inline SVG and assets for illustrations.",
            });
          },
        };
      },
    },
  },
});

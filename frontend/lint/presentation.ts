import { Visitor, type VisitorObject, type parseSync } from "vite";

const boundaries = [
  ["lucide-react", "icons"],
  ["react-aria-components", "ui"],
  ["react-aria", "ui"],
  ["@tanstack/react-form", "form"],
  ["@tanstack/form-core", "form"],
  ["@tanstack/react-table", "table"],
  ["@tanstack/table-core", "table"],
] as const;
const combiners = new Set(["clsx", "cn", "classnames", "classNames", "twMerge"]);
const styles = "Use tv() with base or root and variants for shared or conditional classes.";
type Init = NonNullable<Parameters<NonNullable<VisitorObject["VariableDeclarator"]>>[0]["init"]>;

// Avoid interpreting prose containing words like "hidden" as a style map.
function utilities(value: string) {
  const tokens = value.trim().split(/\s+/);
  const utility =
    /^(?:[\w-]+:)*(?:(?:bg|text|border|rounded|p[xytrbl]?|m[xytrbl]?|gap|grid-cols|font|size|inset|w|h|opacity|shadow|ring|items|justify|leading|tracking|overflow|z|fill|stroke|cursor|space-[xy])-\S+|flex|grid|hidden|block|absolute|relative|inline-flex|truncate|rounded|border|sr-only)$/;
  return (
    tokens.some((token) => utility.test(token)) &&
    tokens.every((token) => utility.test(token) || /[-:[\]]/.test(token))
  );
}
function styleValue(node: Init): boolean {
  switch (node.type) {
    case "TSAsExpression":
    case "TSSatisfiesExpression":
    case "ParenthesizedExpression":
      return styleValue(node.expression);
    case "Literal":
      return typeof node.value === "string" && utilities(node.value);
    case "ObjectExpression":
      return node.properties.some((p) => p.type === "Property" && styleValue(p.value));
    case "ConditionalExpression":
      return styleValue(node.consequent) || styleValue(node.alternate);
    case "LogicalExpression":
      return styleValue(node.right);
    case "BinaryExpression":
      return node.operator === "+" && (styleValue(node.left) || styleValue(node.right));
    case "CallExpression":
      return node.callee.type === "Identifier" && combiners.has(node.callee.name);
    case "TemplateLiteral":
      return node.quasis.some((q) => utilities(q.value.raw));
    default:
      return false;
  }
}

function classProp(name: string) {
  return name === "className" || name.endsWith("ClassName");
}

function assembled(exp: Init): boolean {
  switch (exp.type) {
    case "Literal":
    case "Identifier":
      return false;
    case "TemplateLiteral":
      return exp.expressions.length > 0;
    case "MemberExpression":
      return exp.computed;
    case "CallExpression": {
      const callee = exp.callee;
      if (callee.type === "Identifier" && combiners.has(callee.name)) return true;
      if (
        callee.type === "MemberExpression" &&
        callee.property.type === "Identifier" &&
        callee.property.name === "join"
      )
        return true;
      return exp.arguments.some(
        (arg) =>
          arg.type === "ConditionalExpression" ||
          arg.type === "LogicalExpression" ||
          (arg.type === "BinaryExpression" && arg.operator === "+"),
      );
    }
    default:
      return true;
  }
}

export function presentation(path: string, program: ReturnType<typeof parseSync>["program"]) {
  let problem: string | undefined;
  function check(source: string) {
    for (const [pkg, folder] of boundaries) {
      if (
        (source === pkg || source.startsWith(pkg + "/")) &&
        !path.startsWith("core/" + folder + "/")
      )
        problem = "Import " + pkg + " only in core/" + folder + "/.";
    }
  }
  new Visitor({
    ImportDeclaration(node) {
      check(node.source.value);
    },
    ExportNamedDeclaration(node) {
      if (node.source) check(node.source.value);
    },
    ExportAllDeclaration(node) {
      check(node.source.value);
    },
    ImportExpression({ source }) {
      if (source.type === "Literal" && typeof source.value === "string") check(source.value);
    },
    CallExpression({ callee, arguments: args }) {
      if (callee.type !== "Identifier" || callee.name !== "require") return;
      const source = args.at(0);
      if (source?.type === "Literal" && typeof source.value === "string") check(source.value);
    },
    JSXOpeningElement({ name }) {
      if (name.type === "JSXIdentifier" && name.name === "svg" && !path.startsWith("core/icons/"))
        problem = "Keep inline SVG icons in core/icons/ and illustrations in assets/.";
    },
    VariableDeclarator({ init }) {
      if (init && styleValue(init)) problem = styles;
    },
    ObjectExpression({ properties }) {
      for (const prop of properties) {
        if (prop.type !== "Property") continue;
        const { key, value } = prop;
        if (key.type === "Identifier" && classProp(key.name) && assembled(value)) problem = styles;
      }
    },
    JSXAttribute({ name, value }) {
      if (
        name.type === "JSXIdentifier" &&
        classProp(name.name) &&
        value?.type === "JSXExpressionContainer" &&
        value.expression.type !== "JSXEmptyExpression" &&
        assembled(value.expression)
      )
        problem = styles;
    },
  }).visit(program);
  return problem;
}

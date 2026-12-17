import { z } from "zod";

// Store only route identifiers. Never store product content or access decisions.
const group = z.union([z.literal("product"), z.literal("unscheduled"), z.uuid()]);
const bookmark = z.string().refine((value) => {
  if (value === "" || value === "releases") return true;
  const parts = value.split("/");
  const [root, kind, id] = parts;
  return (
    group.safeParse(root).success &&
    (parts.length === 1 ||
      (["epic", "feature", "pbi", "task"].includes(kind) &&
        z.uuid().safeParse(id).success &&
        parts.length === 3))
  );
});
const destination = z.object({
  hash: bookmark,
  search: z.object({
    view: z.enum(["backlog", "sprint", "releases"]).optional(),
    sprint: z.uuid().optional(),
    board: z.boolean().optional(),
    planning: z.boolean().optional(),
  }),
});
type Destination = z.infer<typeof destination>;

function storageKey(account: string, product: string) {
  return "product-tree.entry." + account + "." + product;
}

export function productEntry(account: string, product: string): Destination {
  try {
    const raw = localStorage.getItem(storageKey(account, product));
    if (raw) {
      const parsed = destination.safeParse(JSON.parse(raw));
      if (parsed.success) return parsed.data;
    }
  } catch (error) {
    if (!(error instanceof SyntaxError || error instanceof DOMException)) throw error;
  }
  return { search: { view: "backlog" }, hash: "" };
}

export function rememberEntry(account: string, product: string, entry: Destination) {
  try {
    localStorage.setItem(storageKey(account, product), JSON.stringify(entry));
  } catch (error) {
    // Private browsing or a full quota must not interfere with navigation.
    if (!(error instanceof DOMException)) throw error;
  }
}

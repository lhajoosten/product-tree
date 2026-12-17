import { expect, test } from "vitest";
import { workReferences } from "./work-reference";
test("references follow identity across reorder and rename, expanding colliding suffixes", () => {
  const a = { id: "01812233-0000-7000-8000-1111111ab123", name: "One" };
  const b = { id: "01812233-0000-7000-8000-2222222ab123", name: "Two" };
  const c = { id: "01812233-0000-7000-8000-1111111ab124", name: "Three" };
  const refs = workReferences([a, b, c], "P");
  expect(refs(a.id)).toBe("P-111AB123");
  expect(refs(b.id)).toBe("P-222AB123");
  expect(refs(c.id)).toBe("P-AB124");
  const renamed = { ...a, name: "Renamed" };
  const next = workReferences([c, b, renamed], "P");
  for (const item of [a, b, c]) expect(next(item.id)).toBe(refs(item.id));
  expect(workReferences([c], "T")(c.id)).toBe("T-AB124");
});

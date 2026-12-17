type Item = { id: string };

// Index the complete product, never the filtered list. UUID suffixes contain
// random bits even when several items share a timestamp.
export function workReferences(items: readonly Item[], prefix: "P" | "T") {
  const references = new Map<string, string>();
  let pending = items.map(({ id }) => ({ id, code: id.replaceAll("-", "").toUpperCase() }));
  for (const width of [5, 8, 12, 16, 24, 32]) {
    const counts = new Map<string, number>();
    for (const { code } of pending) {
      const suffix = code.slice(-width);
      counts.set(suffix, (counts.get(suffix) ?? 0) + 1);
    }
    pending = pending.filter(({ id, code }) => {
      const suffix = code.slice(-width);
      if (counts.get(suffix) !== 1) return true;
      references.set(id, prefix + "-" + suffix);
      return false;
    });
    if (!pending.length) break;
  }
  return (id: string) => references.get(id) ?? id;
}

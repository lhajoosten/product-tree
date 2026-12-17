export function Avatar({ name }: { name: string }) {
  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => Array.from(part)[0])
    .join("")
    .toUpperCase();
  return (
    <span
      aria-hidden="true"
      className="grid size-8 place-items-center rounded-full bg-badge text-xs"
    >
      {initials}
    </span>
  );
}

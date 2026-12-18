import type { ReleasePlan } from "@/api/generated/types.gen";

export function releaseSubtitle(releases: ReleasePlan[], selected?: string | null) {
  const release = releases.find((item) => item.id === selected);
  if (release) {
    if (release.publication?.at(-1)?.state === "confirmed") return "Published " + release.name;
    return (release.accepted ? "Accepted " : "Draft ") + release.name;
  }
  const published = releases.filter((item) => item.publication?.at(-1)?.state === "confirmed");
  if (!published.length) return "No releases published";
  return published.length === 1
    ? "Published " + published[0].name
    : published.length + " releases published";
}

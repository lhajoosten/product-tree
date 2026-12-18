import { defineQuery, useAppQuery } from "@/core/query/query";
import { type DraftPath, versionIndex } from "@/api/specification";

import { versionsKey } from "../lib/versions";
export function useVersions(accountId: string, path: DraftPath) {
  const index = defineQuery(versionsKey(accountId, path), (signal) => versionIndex(path, signal));
  return useAppQuery({ ...index, gcTime: 0 });
}

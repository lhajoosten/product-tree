import { defineQuery, useAppQuery } from "@/core/query/query";
import { type DraftPath, readVersion } from "@/api/specification";

import { versionsKey } from "../lib/versions";
export function useVersion(accountId: string, path: DraftPath, revision: number) {
  const query = defineQuery([...versionsKey(accountId, path), revision], (signal) =>
    readVersion(path, revision, signal),
  );
  return useAppQuery({ ...query, gcTime: 0 });
}

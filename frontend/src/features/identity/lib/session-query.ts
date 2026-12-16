import type { QueryClient } from "@tanstack/react-query";
import { getSession } from "../../../api/identity";
import { routeQuery } from "../../../core/query/query";

let nextCheck = 0;

// A permission check must start its own request even if a focus check is
// still in flight. The router owns the committed session for the page.
export async function freshSession(
  client: QueryClient,
  signal: AbortSignal = new AbortController().signal,
) {
  const query = routeQuery(["session", ++nextCheck], getSession);
  try {
    return await query.load(client, signal);
  } finally {
    client.removeQueries({ queryKey: query.options.queryKey, exact: true });
  }
}

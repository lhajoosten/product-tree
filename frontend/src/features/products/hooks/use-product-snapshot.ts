import { useEffect } from "react";
import { useSuspenseQuery } from "@tanstack/react-query";
import type { RouteQuery } from "@/core/query/query";
import { notifyError } from "@/core/notifications";
import { shouldRefreshAfterFailure } from "@/features/identity/lib/feedback";
import { ApiRequestError } from "@/api/failure";

export function useProductSnapshot<T>(query: RouteQuery<T>) {
  const { data, error } = useSuspenseQuery(query.options);
  useEffect(() => {
    if (error) notifyError("Could not refresh. Showing previously loaded data.");
  }, [error]);
  // Suspense normally retains data on refetch errors. An access rejection must
  // replace the protected page even if the earlier route checks succeeded.
  if (
    error &&
    (!shouldRefreshAfterFailure(error) ||
      (error instanceof ApiRequestError &&
        (error.code === "validation_error" ||
          error.status === 401 ||
          error.status === 403 ||
          error.status === 404)))
  )
    throw error;
  return data;
}

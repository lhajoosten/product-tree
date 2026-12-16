import type { QueryClient } from "@tanstack/react-query";
import { Link, createRootRouteWithContext } from "@tanstack/react-router";

import App, { Page } from "../core/components/App";
import { PageHeading } from "../core/components/PageHeading";

function NotFound() {
  return (
    <Page>
      <PageHeading>Page not found</PageHeading>
      <Link
        to="/"
        className="mt-4 inline-block rounded-sm text-teal-800 underline underline-offset-4"
      >
        Return home
      </Link>
    </Page>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: App,
  notFoundComponent: NotFound,
});

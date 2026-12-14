import { Link, createRootRoute } from "@tanstack/react-router";

import App from "../App";
import { PageHeading } from "../PageHeading";

function NotFound() {
  return (
    <>
      <PageHeading>Page not found</PageHeading>
      <Link
        to="/"
        className="mt-4 inline-block rounded-sm text-teal-800 underline underline-offset-4"
      >
        Return home
      </Link>
    </>
  );
}

export const Route = createRootRoute({ component: App, notFoundComponent: NotFound });

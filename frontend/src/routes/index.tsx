import { createFileRoute } from "@tanstack/react-router";

import { PageHeading } from "../PageHeading";

function Home() {
  return <PageHeading>Home</PageHeading>;
}

export const Route = createFileRoute("/")({ component: Home });

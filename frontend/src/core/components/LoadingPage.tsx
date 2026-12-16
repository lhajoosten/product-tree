import { tv } from "tailwind-variants";
import { useRouter, useRouterState } from "@tanstack/react-router";
import { Skeleton } from "boneyard-js/react";
import layouts from "@/layouts.bones.json";

import { findSkeleton, type Layout } from "@/core/skeletons";

export function LoadingLayout({ name, message }: { name: Layout; message: string }) {
  return (
    <>
      <output className="sr-only">{message}</output>
      <div aria-hidden="true">
        <Skeleton
          name={name}
          initialBones={layouts[name]}
          loading
          color="#e2e8e4"
          darkColor="#304357"
          animate="pulse"
        >
          {null}
        </Skeleton>
      </div>
    </>
  );
}

const page = tv({
  base: "h-dvh overflow-hidden",
  variants: { full: { false: "mx-auto max-w-6xl" } },
});

export function LoadingPage() {
  const router = useRouter();
  const { pathname, searchStr, hash } = useRouterState({ select: (state) => state.location });
  const [, , route] = router.getMatchedRoutes(pathname);
  const layout = route && findSkeleton(route.fullPath, searchStr, hash);
  if (!layout) return <output>Loading…</output>;
  return (
    <div data-loading-page className={page({ full: layout.fullWidth })}>
      <LoadingLayout {...layout} />
    </div>
  );
}

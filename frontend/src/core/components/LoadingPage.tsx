import { useEffect, useState } from "react";
import { useRouter, useRouterState } from "@tanstack/react-router";
import type { ResponsiveBones } from "boneyard-js";
import { Skeleton } from "boneyard-js/react";
import layouts from "@/layouts.bones.json";
import { findSkeleton, type Layout } from "@/core/skeletons";
import { paneColumns, productSplit, productBody, productContent } from "@/core/ui/product-layout";

function Bones({ name, bones }: { name: string; bones: ResponsiveBones }) {
  return (
    <Skeleton
      name={name}
      initialBones={bones}
      select="viewport"
      loading
      color="#e2e8e4"
      darkColor="#304357"
      animate="pulse"
    >
      {null}
    </Skeleton>
  );
}

export function LoadingPanel({
  name,
  message,
}: {
  name: "roles" | "policy" | "draft";
  message: string;
}) {
  const [visible, show] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => show(true), 150);
    return () => clearTimeout(timer);
  }, []);
  return (
    <>
      <output className="sr-only">{message}</output>
      {visible && (
        <div aria-hidden="true">
          <Bones name={name} bones={layouts[name]} />
        </div>
      )}
    </>
  );
}

function PageBones({ name }: { name: Layout }) {
  const bones = layouts[name];
  if ("breakpoints" in bones)
    return (
      <div className="mx-auto max-w-6xl">
        <Bones name={name} bones={bones} />
      </div>
    );
  return (
    <div className="grid h-full grid-cols-1 grid-rows-[auto_minmax(0,1fr)]">
      <div className="mx-auto w-full max-w-6xl">
        <Bones name={name + "-header"} bones={bones.header} />
      </div>
      <div className={productSplit()} style={paneColumns()}>
        <div className="min-w-0 overflow-hidden max-[740px]:max-h-[40%]">
          <Bones name={name + "-explorer"} bones={bones.explorer} />
        </div>
        <div className="hidden min-[740px]:block" />
        <div className={productContent({ class: "overflow-hidden" })}>
          <Bones name={name + "-navigation"} bones={bones.navigation} />
          <div
            className={productBody({
              work: name === "detail",
              list: name === "releases" || name === "backlog" || name === "sprint",
            })}
          >
            <Bones name={name} bones={bones.body} />
          </div>
        </div>
      </div>
    </div>
  );
}

export function LoadingPage() {
  const router = useRouter();
  const { pathname, searchStr, hash } = useRouterState({ select: (state) => state.location });
  const [, , route] = router.getMatchedRoutes(pathname);
  const layout = route && findSkeleton(route.fullPath, searchStr, hash);
  if (!layout) return <output>Loading…</output>;
  return (
    <div data-loading-page className="h-dvh overflow-hidden">
      <output className="sr-only">{layout.message}</output>
      <div aria-hidden="true" className="h-full">
        <PageBones name={layout.name} />
      </div>
    </div>
  );
}

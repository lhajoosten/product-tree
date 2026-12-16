import { useRouterState } from "@tanstack/react-router";
import { Skeleton } from "boneyard-js/react";
import layouts from "./layouts.bones.json";

type Layout = keyof typeof layouts;

export function LoadingLayout({ name, message }: { name: Layout; message: string }) {
  return (
    <>
      <output className="sr-only">{message}</output>
      <div aria-hidden="true">
        <Skeleton name={name} initialBones={layouts[name]} loading color="#e2e8e4" animate="pulse">
          {null}
        </Skeleton>
      </div>
    </>
  );
}

function pageLayout(pathname: string, search: string, hash: string): Layout {
  const params = new URLSearchParams(search);
  if (pathname === "/") return params.get("join") === "true" ? "join" : "account";
  if (pathname.includes("/products/")) {
    const view = params.get("view");
    if (view === "backlog" || view === "sprint") return view;
    return /\/(pbi|task)\//.test(hash) ? "detail" : "tree";
  }
  const tab = params.get("tab");
  if (tab === "settings" || tab === "members") return tab;
  return params.get("admin") === "true" ? "members" : "products";
}

export function LoadingPage() {
  const { pathname, searchStr, hash } = useRouterState({ select: (state) => state.location });
  const message =
    pathname === "/"
      ? "Loading account…"
      : pathname.includes("/products/")
        ? "Loading product…"
        : "Loading workspace…";
  return (
    <div className="h-dvh overflow-hidden">
      <LoadingLayout name={pageLayout(pathname, searchStr, hash)} message={message} />
    </div>
  );
}

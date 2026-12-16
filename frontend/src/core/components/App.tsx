import { tv } from "tailwind-variants";
import { Feedback } from "./Feedback";
import { Link, Outlet, useRouterState } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import brand from "../../assets/brand.svg";

export default function App() {
  const app = useRef<HTMLDivElement>(null);
  const pathname = useRouterState({
    select: (state) => state.resolvedLocation?.pathname ?? state.location.pathname,
  });
  const previousPathname = useRef(pathname);

  useEffect(() => {
    if (previousPathname.current === pathname) return;

    previousPathname.current = pathname;
    app.current?.querySelector<HTMLHeadingElement>("h1")?.focus({ preventScroll: true });
  }, [pathname]);

  return (
    <div ref={app} className="app min-h-dvh bg-stone-50 text-stone-950">
      <Feedback>
        <Outlet />
      </Feedback>
    </div>
  );
}

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <span className="flex items-center gap-2 text-lg font-semibold">
      <img src={brand} alt="" width="30" height="30" />
      <span className={compact ? "hidden sm:inline" : undefined}>Product Tree</span>
    </span>
  );
}

const page = tv({
  slots: { root: "grid h-dvh grid-cols-1 grid-rows-[auto_minmax(0,1fr)]", main: "" },
  variants: {
    layout: {
      standard: { main: "mx-auto max-w-6xl px-4 py-8 sm:px-8 sm:py-12" },
      full: { main: "min-h-0 w-full overflow-auto [scrollbar-width:thin]" },
    },
  },
});
export function Page({
  children,
  header,
  layout = "standard",
}: {
  children: React.ReactNode;
  header?: React.ReactNode;
  layout?: "standard" | "full";
}) {
  const { root, main } = page({ layout });
  const content = (
    <>
      {header ?? (
        <header className="border-b border-stone-200 bg-white">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-8 gap-y-2 px-4 py-3 sm:px-8">
            <Brand />
            <nav aria-label="Main">
              <Link
                to="/"
                activeOptions={{ exact: true }}
                className="inline-flex min-h-9 items-center rounded-md px-3 text-sm font-medium hover:bg-stone-100 aria-[current=page]:bg-teal-50 aria-[current=page]:text-teal-900"
              >
                Home
              </Link>
            </nav>
          </div>
        </header>
      )}
      <main className={main()}>{children}</main>
    </>
  );
  return layout === "full" ? <div className={root()}>{content}</div> : content;
}

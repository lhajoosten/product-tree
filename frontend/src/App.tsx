import { Link, Outlet, useRouterState } from "@tanstack/react-router";
import { useEffect, useRef } from "react";

export default function App() {
  const main = useRef<HTMLElement>(null);
  const pathname = useRouterState({
    select: (state) => state.resolvedLocation?.pathname ?? state.location.pathname,
  });
  const previousPathname = useRef(pathname);

  useEffect(() => {
    if (previousPathname.current === pathname) return;

    previousPathname.current = pathname;
    main.current?.querySelector<HTMLHeadingElement>("h1")?.focus({ preventScroll: true });
  }, [pathname]);

  return (
    <div className="min-h-dvh bg-stone-50 text-stone-950">
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-8 gap-y-2 px-4 py-3 sm:px-8">
          <span className="text-lg font-semibold">Product Tree</span>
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
      <main ref={main} className="mx-auto max-w-6xl px-4 py-8 sm:px-8 sm:py-12">
        <Outlet />
      </main>
    </div>
  );
}

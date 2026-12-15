import { Link, Outlet, useRouterState } from "@tanstack/react-router";
import { useEffect, useRef } from "react";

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
      <Outlet />
    </div>
  );
}

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <span className="flex items-center gap-2 text-lg font-semibold">
      <svg aria-hidden="true" width="30" height="30" viewBox="0 0 30 30" fill="#075e48">
        <path d="M13.5 29v-7C6 18 2 12 2 3c8 2 12 8 12 15l3 2v9zM15 1l4 5-4 5-4-5z" />
        <path fill="#209768" d="M16 19C16 10 21 5 28 3c0 8-5 15-12 18z" />
      </svg>
      <span className={compact ? "hidden sm:inline" : undefined}>Product Tree</span>
    </span>
  );
}

export function Page({
  children,
  header,
}: {
  children: React.ReactNode;
  header?: React.ReactNode;
}) {
  return (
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
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-8 sm:py-12">{children}</main>
    </>
  );
}

import { tv } from "tailwind-variants";
import { AppearanceProvider, AppearanceSelect } from "./Appearance";
import { Feedback } from "./Feedback";
import { Link, Outlet, useRouterState } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import brand from "@/assets/brand.svg";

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
    <div data-route-shell ref={app} className="min-h-dvh">
      <AppearanceProvider>
        <Feedback>
          <Outlet />
        </Feedback>
      </AppearanceProvider>
    </div>
  );
}

const brandLabel = tv({ variants: { compact: { true: "hidden sm:inline" } } });
export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <span className="flex items-center gap-2 text-lg font-semibold">
      <img src={brand} alt="" width="30" height="30" />
      <span className={brandLabel({ compact })}>Product Tree</span>
    </span>
  );
}

const page = tv({
  slots: {
    root: "min-h-dvh bg-surface text-foreground",
    main: "",
    header: "border-b border-divider bg-surface",
    bar: "mx-auto flex max-w-6xl flex-wrap items-center gap-x-8 gap-y-2 px-4 py-3 sm:px-8",
  },
  variants: {
    layout: {
      standard: {
        root: "bg-subtle text-foreground",
        main: "mx-auto max-w-6xl px-4 py-8 sm:px-8 sm:py-12",
      },
      picker: { main: "mx-auto max-w-6xl px-4 py-8 sm:px-8 sm:py-12" },
      account: {
        root: "relative mx-auto max-w-[1280px] min-[920px]:has-[[data-illustrated=true]]:[&>header]:inset-[38px_calc(48%+24px)_auto_max(24px,calc(26%-187px))]",
        header:
          "absolute inset-[24px_24px_auto] min-[920px]:inset-[32px_40px_auto] border-none bg-transparent [&_span]:text-[20px] [&_span]:tracking-[-0.04em]",
        bar: "justify-between p-0 sm:p-0",
      },
      workspace: {
        root: "grid h-dvh grid-cols-1 grid-rows-[auto_minmax(0,1fr)]",
        main: "mx-auto w-full max-w-6xl overflow-auto px-4 pt-6 pb-8 sm:px-8 sm:pb-12 [scrollbar-width:thin] [&_h1]:text-[clamp(24px,6.6vw,28px)] [&_h1]:tracking-[-0.04em] [&_h1]:wrap-anywhere",
      },
      full: {
        root: "grid h-dvh grid-cols-1 grid-rows-[auto_minmax(0,1fr)]",
        main: "min-h-0 w-full overflow-auto [scrollbar-width:thin]",
      },
    },
  },
});
export function Page({
  children,
  header,
  layout = "standard",
  brandOnly = false,
}: {
  children: React.ReactNode;
  header?: React.ReactNode;
  brandOnly?: boolean;
  layout?: "standard" | "full" | "workspace" | "picker" | "account";
}) {
  const { root, main, header: pageHeader, bar } = page({ layout });
  return (
    <div data-app className={root()}>
      {header ?? (
        <header className={pageHeader()}>
          <div className={bar()}>
            <Brand />
            {!brandOnly && (
              <nav aria-label="Main" className="flex items-center gap-2">
                <AppearanceSelect compact />
                <Link
                  to="/"
                  activeOptions={{ exact: true }}
                  className="inline-flex min-h-9 items-center rounded-md px-3 text-sm font-medium hover:bg-hover aria-[current=page]:bg-badge aria-[current=page]:text-link"
                >
                  Home
                </Link>
              </nav>
            )}
          </div>
        </header>
      )}
      <main className={main()}>{children}</main>
    </div>
  );
}

import { useRouterState } from "@tanstack/react-router";
import { Brand } from "./App";

export function LoadingPage() {
  const path = useRouterState({ select: (state) => state.location.pathname });
  const home = path === "/";
  const tree = path.includes("/products/");
  return (
    <div className="min-h-dvh bg-stone-50 text-stone-950">
      <div className="border-b border-stone-200 bg-white">
        <div className="mx-auto max-w-6xl px-4 py-4 sm:px-8">
          <Brand />
        </div>
      </div>
      <main
        className={
          home ? "mx-auto max-w-[600px] px-4 py-16" : "mx-auto max-w-6xl px-4 py-10 sm:px-8"
        }
      >
        <output className="block text-sm font-medium text-teal-800">
          {home ? "Loading account…" : tree ? "Loading product…" : "Loading workspace…"}
        </output>
        <div aria-hidden="true" className="mt-4 space-y-6 motion-safe:animate-pulse">
          <div className="h-8 w-2/5 max-w-64 rounded-lg bg-stone-200" />
          {tree ? (
            <div className="grid gap-5 md:grid-cols-[1fr_2fr]">
              <div className="h-48 rounded-xl bg-stone-200 md:h-96" />
              <div className="h-72 rounded-xl border border-stone-200 bg-white" />
            </div>
          ) : (
            <div className={home ? "space-y-3" : "grid gap-5 sm:grid-cols-2 lg:grid-cols-3"}>
              {["first", "second", "third"].map((key) => (
                <div
                  key={key}
                  className="overflow-hidden rounded-xl border border-stone-200 bg-white"
                >
                  {!home && <div className="h-28 bg-stone-200" />}
                  <div className="m-5 h-4 w-1/2 rounded bg-stone-200" />
                </div>
              ))}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}

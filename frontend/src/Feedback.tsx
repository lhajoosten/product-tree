import { useRouterState } from "@tanstack/react-router";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";

// Only a confirmed change returns a message. Reads and recovery paths return nothing.
export type Action = () => Promise<string | void>;
const ActionContext = createContext<((action: Action) => Promise<void>) | null>(null);

export function useActionFeedback() {
  const track = useContext(ActionContext);
  if (!track) throw new Error("Missing Feedback provider");
  return track;
}

export function Feedback({ children }: { children: ReactNode }) {
  const loading = useRouterState({ select: (state) => state.isLoading });
  const [pending, setPending] = useState(0);
  const [notice, setNotice] = useState<{ message: string }>();
  const dismiss = useCallback(
    () => setNotice((current) => (current === notice ? undefined : current)),
    [notice],
  );
  const track = useCallback(async (action: Action) => {
    setPending((count) => count + 1);
    setNotice(undefined);
    try {
      const message = await action();
      if (message) setNotice({ message });
    } finally {
      setPending((count) => count - 1);
    }
  }, []);

  return (
    <ActionContext value={track}>
      {children}
      {(loading || pending > 0) && (
        <div className="pointer-events-none fixed inset-x-0 top-0 z-50 h-1 overflow-hidden bg-teal-100">
          <progress className="sr-only" aria-label={pending ? "Working" : "Loading"} />
          <div className="h-full bg-teal-700 motion-safe:w-1/3 motion-safe:animate-[progress_1.2s_ease-in-out_infinite]" />
        </div>
      )}
      <div aria-live="polite" aria-atomic="true">
        {notice && <Toast message={notice.message} dismiss={dismiss} />}
      </div>
    </ActionContext>
  );
}

function Toast({ message, dismiss }: { message: string; dismiss: () => void }) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (hovered || focused) return undefined;
    const timer = window.setTimeout(dismiss, 5000);
    return () => window.clearTimeout(timer);
  }, [dismiss, hovered, focused]);

  return (
    <div
      className="fixed inset-x-4 bottom-5 z-50 mx-auto flex w-fit max-w-[calc(100%-2rem)] items-center gap-3 rounded-xl bg-teal-950 py-2 pr-2 pl-4 text-sm font-medium text-white shadow-lg"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <span
        aria-hidden="true"
        className="grid size-5 shrink-0 place-items-center rounded-full bg-emerald-200 text-teal-950"
      >
        ✓
      </span>
      {message}
      <button
        type="button"
        aria-label="Dismiss notification"
        onClick={dismiss}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        className="size-9 shrink-0 rounded-lg text-xl hover:bg-white/15 focus-visible:outline-white"
      >
        ×
      </button>
    </div>
  );
}

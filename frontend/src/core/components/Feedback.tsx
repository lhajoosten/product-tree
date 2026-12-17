import { useRouterState } from "@tanstack/react-router";
import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useState,
  type ReactNode,
} from "react";
import { useAppearance } from "./Appearance";
import { createPortal } from "react-dom";
import { Toaster } from "sonner";
import { notifySuccess } from "@/core/notifications";

// A handled conflict or uncertain write can resolve without confirming the change.
export type Action = () => Promise<boolean | void>;
type Track = (action: Action, success?: string) => Promise<void>;
const ActionContext = createContext<Track | null>(null);

export function useActionFeedback() {
  const track = useContext(ActionContext);
  if (!track) throw new Error("Missing Feedback provider");
  return track;
}

// Native modal dialogs make the rest of the document inert, including Retry actions.
const ToastTarget = createContext<(node: HTMLDivElement | null) => void>(() => {});
export function DialogNotifications() {
  const target = useContext(ToastTarget);
  return <div ref={target} />;
}

export function Feedback({ children }: { children: ReactNode }) {
  const [target, setTarget] = useState<HTMLDivElement | null>(null);
  // Keep the portal container stable so moving it never resets active notifications.
  const [host] = useState(() => document.createElement("div"));
  useLayoutEffect(() => {
    (target ?? document.body).append(host);
    return () => host.remove();
  }, [host, target]);
  const { theme } = useAppearance();
  const loading = useRouterState({ select: (state) => state.isLoading });
  const [pending, setPending] = useState(0);
  const track = useCallback(async (action: Action, success?: string) => {
    setPending((count) => count + 1);
    try {
      const confirmed = await action();
      if (confirmed !== false) notifySuccess(success);
    } finally {
      setPending((count) => count - 1);
    }
  }, []);

  const notifications = (
    <Toaster
      theme={theme}
      position="bottom-center"
      duration={5000}
      richColors
      closeButton
      toastOptions={{ closeButtonAriaLabel: "Dismiss notification" }}
    />
  );
  return (
    <ActionContext value={track}>
      <ToastTarget value={setTarget}>{children}</ToastTarget>
      {(loading || pending > 0) && (
        <div className="pointer-events-none fixed inset-x-0 top-0 z-50 h-1 overflow-hidden bg-track">
          <progress className="sr-only" aria-label={pending ? "Working" : "Loading"} />
          <div className="h-full bg-focus motion-safe:w-1/3 motion-safe:animate-[progress_1.2s_ease-in-out_infinite]" />
        </div>
      )}
      {createPortal(notifications, host)}
    </ActionContext>
  );
}

import { useRef, useLayoutEffect, useEffectEvent } from "react";

export function useInspectorDialog(onDismiss: () => void) {
  const dialog = useRef<HTMLDialogElement>(null);
  const dismiss = useEffectEvent(onDismiss);
  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return undefined;
    // Keep the list interactive beside the panel, but trap focus when it covers the list.
    const narrow = window.matchMedia("(width < 48rem)");
    const present = () => {
      element.close();
      if (narrow.matches) element.showModal();
      else element.show();
      element
        .querySelector<HTMLButtonElement>('button[aria-label="Close details"]')
        ?.focus({ preventScroll: true });
    };
    function escape(event: KeyboardEvent) {
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !narrow.matches &&
        !document.querySelector("dialog:modal, :popover-open")
      )
        dismiss();
    }
    present();
    narrow.addEventListener("change", present);
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("keydown", escape);
      narrow.removeEventListener("change", present);
      element.close();
    };
  }, []);
  return dialog;
}

import { useState, useLayoutEffect, useRef } from "react";
export function useComposerFocus(busy: boolean) {
  const [adding, setAdding] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const restore = useRef(false);
  useLayoutEffect(() => {
    if (!adding && !busy && restore.current) {
      restore.current = false;
      trigger.current?.focus({ preventScroll: true });
    }
  }, [adding, busy]);
  function close() {
    restore.current = true;
    setAdding(false);
  }
  return { adding, trigger, close, setAdding };
}

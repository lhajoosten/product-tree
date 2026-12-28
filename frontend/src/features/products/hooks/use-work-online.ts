import { useSyncExternalStore } from "react";

function subscribe(update: () => void) {
  window.addEventListener("online", update);
  window.addEventListener("offline", update);
  return () => {
    window.removeEventListener("online", update);
    window.removeEventListener("offline", update);
  };
}

function online() {
  return navigator.onLine;
}

export function useWorkOnline() {
  return useSyncExternalStore(subscribe, online);
}

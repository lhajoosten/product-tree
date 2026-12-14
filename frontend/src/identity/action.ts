import { useState } from "react";

import { IdentityRequestError } from "../api/identity";

function message(error: unknown, fallback: string) {
  if (error instanceof DOMException && error.name === "NotAllowedError") {
    return "The passkey request was canceled or timed out.";
  }
  if (error instanceof IdentityRequestError) {
    switch (error.status) {
      case 401:
        return "Your session has ended. Sign in again.";
      case 403:
      case 404:
        return "You no longer have permission for this action. Reload to see your current access.";
      case 429:
        return "Too many attempts. Wait a few minutes and try again.";
    }
  }
  return fallback;
}

export function useIdentityAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function run(action: () => Promise<void>, fallback: string) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (failure) {
      setError(message(failure, fallback));
    } finally {
      setBusy(false);
    }
  }

  return { busy, error, run };
}

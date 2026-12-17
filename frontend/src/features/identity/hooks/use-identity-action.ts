import { useActionFeedback, type Action } from "@/core/components/Feedback";
import { useRouter } from "@tanstack/react-router";
import { useState, useRef } from "react";
import { signInWithPasskey } from "@/api/identity";
import { useIdentityRecovery } from "./use-identity-recovery";
import type { IdentityFeedback } from "@/features/identity/lib/feedback";
import { describeIdentityFailure } from "@/features/identity/lib/feedback";

export function useIdentityAction() {
  const router = useRouter();
  const track = useActionFeedback();
  const recovery = useIdentityRecovery();
  const [pending, setPending] = useState<string>();
  const running = useRef(false);
  const [feedback, setFeedback] = useState<IdentityFeedback | null>(null);

  async function handleFailure(result: IdentityFeedback) {
    if (result.kind === "access" && recovery) recovery.showAccessFeedback(result);
    else setFeedback(result);

    if (result.kind === "sign-in") recovery?.expire(result.requestId);
    if (result.kind === "sign-in" || result.kind === "access") {
      await router.invalidate({ sync: true });
    }
  }

  async function run(
    action: Action,
    fallback: string,
    { success, target = "submit" }: { success?: string; target?: string } = {},
  ) {
    if (running.current) return;
    running.current = true;
    setPending(target);
    if (target !== "verify") setFeedback(null);
    if (recovery?.state.accessFeedback) recovery.showAccessFeedback();
    try {
      await track(action, success);
    } catch (failure) {
      await handleFailure(describeIdentityFailure(failure, fallback));
    } finally {
      running.current = false;
      setPending(undefined);
    }
  }

  function verify(method?: "password") {
    void run(
      async () => {
        if (method !== "password") await signInWithPasskey(true);
        await router.invalidate({ sync: true });
        setFeedback({
          kind: "notice",
          message:
            method === "password"
              ? "Identity verified. Submit your change again."
              : "Passkey verified. Submit your change again.",
        });
      },
      "Could not verify your passkey. Try again.",
      { target: "verify" },
    );
  }

  return { busy: pending !== undefined, pending, feedback, run, verify };
}

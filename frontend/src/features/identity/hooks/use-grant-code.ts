import { useState } from "react";
import { ApiRequestError } from "@/api/failure";
import { zEmailConfirmation, zToken } from "@/api/generated/zod.gen";

type CodeError = { message: string; requestId?: string };

const messages = {
  "verification code": {
    incomplete: "Enter the 8-digit code.",
    rejected: "This code is invalid or expired. Enter the latest code or resend it.",
  },
  code: {
    incomplete: "Paste the full 43-character code.",
    rejected: "We couldn’t use this code. Paste the full code or ask the sender for a new one.",
  },
  token: {
    incomplete: "Paste the full 43-character token.",
    rejected:
      "We couldn’t use this token. Check the full token or ask the person who runs Product Tree for a new one.",
  },
};

export function useGrantCode(
  value: string,
  setValue: (value: string) => void,
  kind: keyof typeof messages = "code",
) {
  const numeric = kind === "verification code";
  const [error, setError] = useState<CodeError>();
  function change(next: string) {
    setError(undefined);
    setValue(numeric ? next.replace(/\s/g, "") : next);
  }
  async function submit(action: (token: string) => Promise<void>) {
    const schema = numeric ? zEmailConfirmation.shape.code : zToken;
    const token = schema.safeParse(value.trim());
    if (!token.success) {
      setError({ message: messages[kind].incomplete });
      return false;
    }
    setError(undefined);
    try {
      await action(token.data);
      return true;
    } catch (failure) {
      if (!(failure instanceof ApiRequestError)) throw failure;
      if (numeric && failure.code === "authentication_rate_limited") {
        setError({
          message: "Too many incorrect attempts. Resend the code to try again.",
          requestId: failure.requestId,
        });
        return false;
      }
      if (failure.code !== "authentication_failed") throw failure;
      setError({
        message: messages[kind].rejected,
        requestId: failure.requestId,
      });
      return false;
    }
  }
  return { kind, numeric, value, change, error, submit };
}

import { useState } from "react";
import { ApiRequestError } from "@/api/failure";
import { zToken } from "@/api/generated/zod.gen";

type CodeError = { message: string; requestId?: string };

const messages = {
  "verification code": {
    incomplete: "Paste the full 43-character code.",
    rejected: "This code is invalid or expired. Paste the latest code or resend it.",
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
  const [error, setError] = useState<CodeError>();
  function change(next: string) {
    setError(undefined);
    setValue(next);
  }
  async function submit(action: (token: string) => Promise<void>) {
    const token = zToken.safeParse(value.trim());
    if (!token.success) {
      setError({ message: messages[kind].incomplete });
      return false;
    }
    setError(undefined);
    try {
      await action(token.data);
      return true;
    } catch (failure) {
      if (!(failure instanceof ApiRequestError) || failure.code !== "authentication_failed")
        throw failure;
      setError({
        message: messages[kind].rejected,
        requestId: failure.requestId,
      });
      return false;
    }
  }
  return { kind, value, change, error, submit };
}

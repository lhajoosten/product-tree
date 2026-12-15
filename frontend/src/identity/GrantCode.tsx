import { useId, useState } from "react";
import { ApiRequestError } from "../api/failure";
import { zToken } from "../api/generated/zod.gen";
import { RequestReference } from "./controls";

export const accountInput =
  "mt-1.5 block min-w-0 w-full rounded-md border border-[#c3d3ca] px-3 py-2.5 text-[15px] font-normal aria-invalid:border-red-700";

type CodeError = { message: string; requestId?: string };

const messages = {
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
      return;
    }
    setError(undefined);
    try {
      await action(token.data);
    } catch (failure) {
      if (!(failure instanceof ApiRequestError) || failure.code !== "authentication_failed")
        throw failure;
      setError({
        message: messages[kind].rejected,
        requestId: failure.requestId,
      });
    }
  }
  return { kind, value, change, error, submit };
}

export function GrantCode({
  label,
  code,
  disabled,
  hint,
}: {
  label: string;
  code: ReturnType<typeof useGrantCode>;
  disabled: boolean;
  hint?: string;
}) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  return (
    <div>
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          className={accountInput + " pr-12"}
          type={visible ? "text" : "password"}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          autoCorrect="off"
          placeholder={`Paste your ${code.kind}`}
          value={code.value}
          disabled={disabled}
          onChange={(event) => code.change(event.currentTarget.value)}
          aria-required="true"
          aria-invalid={!!code.error}
          aria-describedby={
            [hint && id + "-hint", code.error && id + "-error"].filter(Boolean).join(" ") ||
            undefined
          }
        />
        <button
          type="button"
          className="absolute inset-y-0 right-0 grid w-11 place-items-center text-[#526c5f]"
          aria-label={`${visible ? "Hide" : "Show"} ${code.kind}`}
          onClick={() => setVisible(!visible)}
        >
          <VisibilityIcon visible={visible} />
        </button>
      </div>
      {hint && (
        <p id={id + "-hint"} className="mt-1.5 text-[13px] text-slate-600">
          {hint}
        </p>
      )}
      {code.error && (
        <>
          <p role="alert" id={id + "-error"} className="mt-2 text-sm text-red-700">
            {code.error.message}
          </p>
          <RequestReference requestId={code.error.requestId} />
        </>
      )}
    </div>
  );
}

export function VisibilityIcon({ visible }: { visible: boolean }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      className="size-5"
    >
      <path d="M2 12Q12 -4 22 12Q12 28 2 12Z" />
      <circle cx="12" cy="12" r="3" />
      {visible && <path d="M3 3l18 18" />}
    </svg>
  );
}

import { tv } from "tailwind-variants";
import { VisibilityIcon } from "@/core/icons";
import { useId, useState } from "react";
import { RequestReference } from "./controls";
import { useGrantCode } from "@/features/identity/hooks/use-grant-code";

export const accountInput = tv({
  base: "mt-1.5 block min-w-0 w-full rounded-md border border-input px-3 py-2.5 text-[15px] font-normal aria-invalid:border-error",
});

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
  const [visible, setVisible] = useState(code.numeric);
  return (
    <div>
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          className={accountInput({ className: "pr-12" })}
          type={visible ? "text" : "password"}
          inputMode={code.numeric ? "numeric" : undefined}
          autoComplete={code.numeric ? "one-time-code" : "off"}
          autoCapitalize="none"
          spellCheck={false}
          autoCorrect="off"
          placeholder={code.numeric ? "8-digit code" : `Paste your ${code.kind}`}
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
          className="absolute inset-y-0 right-0 grid w-11 place-items-center text-muted"
          aria-label={`${visible ? "Hide" : "Show"} ${code.kind}`}
          onClick={() => setVisible(!visible)}
        >
          <VisibilityIcon visible={visible} />
        </button>
      </div>
      {hint && (
        <p id={id + "-hint"} className="mt-1.5 text-[13px] text-muted">
          {hint}
        </p>
      )}
      {code.error && (
        <>
          <p role="alert" id={id + "-error"} className="mt-2 text-sm text-error">
            {code.error.message}
          </p>
          <RequestReference requestId={code.error.requestId} />
        </>
      )}
    </div>
  );
}

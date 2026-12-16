import { Button } from "../../../core/components/Button";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { VisibilityIcon, accountInput } from "./GrantCode";
import { useIdentityAction } from "../hooks/use-identity-action";
import { ActionFeedback } from "./controls";
import { buttonClass, secondaryClass } from "../lib/forms";

type Props = {
  workspace: string;
  role: string;
  token: string;
  check: () => Promise<boolean>;
  close: () => void;
};

export function InvitationResult({ workspace, role, token, check, close }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [visible, setVisible] = useState(false);
  const [copy, setCopy] = useState<"idle" | "success" | "manual">("idle");
  const { busy, pending, feedback, run } = useIdentityAction();

  useEffect(() => {
    function mask() {
      setVisible(false);
    }
    window.addEventListener("blur", mask);
    return () => window.removeEventListener("blur", mask);
  }, []);

  function access(target: string, action: () => Promise<void> | void) {
    if (busy) return;
    void run(
      async () => {
        if ((await check()) && input.current) await action();
      },
      "Could not confirm your access. Try again.",
      { target },
    );
  }
  async function write() {
    // Clipboard availability and permission failures both require a manual alternative.
    try {
      await navigator.clipboard.writeText(token);
      setCopy("success");
    } catch {
      setCopy("manual");
    }
  }
  function select() {
    const field = input.current;
    if (!field) return;
    // Commit the full text before selecting it. Changing the input type resets the selection.
    flushSync(() => setVisible(true));
    field.focus();
    field.select();
  }
  return (
    <>
      <p>
        One person can use this code to join <strong>{workspace}</strong> as{" "}
        {role === "Viewer" ? "a" : "an"} <strong>{role}</strong>.
      </p>
      <div>
        <label htmlFor="issued-code" className="font-medium">
          Invitation code
        </label>
        <div className="relative">
          <input
            id="issued-code"
            ref={input}
            className={accountInput + " pr-12"}
            readOnly
            autoComplete="off"
            spellCheck={false}
            type={visible ? "text" : "password"}
            value={visible ? token : "•".repeat(24)}
          />
          <Button
            loading={pending === "show"}
            type="button"
            className="absolute inset-y-0 right-0 grid w-11 place-items-center"
            disabled={busy}
            aria-label={visible ? "Hide code" : "Show code"}
            onClick={() => (visible ? setVisible(false) : access("show", () => setVisible(true)))}
          >
            <VisibilityIcon visible={visible} />
          </Button>
        </div>
        <p className="mt-2 text-[13px] text-slate-600">
          Share privately. Single-use. Expires in 24 hours.
        </p>
      </div>
      {feedback && <ActionFeedback feedback={feedback} />}
      {copy === "success" && <output>Code copied.</output>}
      {copy === "manual" && (
        <div className="space-y-2">
          <p role="alert">Clipboard unavailable. Select the code and copy it manually.</p>
          <Button
            loading={pending === "select"}
            type="button"
            disabled={busy}
            className={secondaryClass}
            onClick={() => access("select", select)}
          >
            Select code
          </Button>
        </div>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" className={secondaryClass} disabled={busy} onClick={close}>
          Done
        </button>
        <Button
          loading={pending === "copy"}
          type="button"
          className={buttonClass + " inline-flex items-center gap-2"}
          disabled={busy}
          onClick={() => {
            setCopy("idle");
            access("copy", write);
          }}
        >
          <svg
            aria-hidden="true"
            width="17"
            height="17"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
          >
            <path d="M8 8h13v13H8zM5 16H3V3h13v2" />
          </svg>
          Copy code
        </Button>
      </div>
    </>
  );
}

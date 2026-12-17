import { useEffect, useRef, useState } from "react";
import { Button } from "@/core/ui/Button";
import { Checkbox } from "@/core/ui/Checkbox";
import { actionButton } from "@/core/ui/controls";
function download(text: string) {
  const url = URL.createObjectURL(new Blob([text + "\n"], { type: "text/plain" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "product-tree-recovery-codes.txt";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function SaveCodes({ codes, close }: { codes: string[]; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [saved, setSaved] = useState(false);
  const [message, setMessage] = useState("");
  const text = codes.join("\n");
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setMessage("Recovery codes copied.");
    } catch {
      setMessage("Clipboard unavailable. Select the codes to copy them manually.");
    }
  }
  return (
    <dialog
      ref={dialog}
      onCancel={(event) => {
        event.preventDefault();
        if (saved) close();
        else setMessage("Save your codes and check the box to finish.");
      }}
      aria-labelledby="save-codes"
      className="m-auto w-[calc(100%-28px)] max-w-lg space-y-4 rounded-2xl bg-raised p-5 text-sm text-foreground shadow-xl backdrop:bg-scrim sm:p-7"
    >
      <h2 id="save-codes" className="text-xl font-semibold">
        Save your recovery codes
      </h2>
      <p>
        This is the only time you’ll see these codes. Store them somewhere safe, separate from your
        authenticator. If you lose this copy, generate a new set.
      </p>
      <ul className="space-y-1 rounded-lg bg-inset p-3 font-mono text-sm break-all">
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          className={actionButton({ tone: "secondary" })}
          onClick={() => void copy()}
        >
          Copy codes
        </Button>
        <Button
          type="button"
          className={actionButton({ tone: "secondary" })}
          onClick={() => download(text)}
        >
          Download
        </Button>
      </div>
      {message && <output className="block">{message}</output>}
      <Checkbox checked={saved} onChange={setSaved}>
        I’ve saved my recovery codes
      </Checkbox>
      <Button type="button" className={actionButton()} disabled={!saved} onClick={close}>
        Finish
      </Button>
    </dialog>
  );
}

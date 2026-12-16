import { Button } from "../components/Button";
import { BackgroundPicker } from "./CardBackground";
import { zCardBackground } from "../api/generated/zod.gen";
import { Link, useRouter } from "@tanstack/react-router";
import { useEffect, useId, useRef, useState } from "react";

import { ApiRequestError } from "../api/failure";
import type { ProductSummary, WorkspaceSummary } from "../api/generated/types.gen";
import { skipped } from "../api/query";
import { useCreateProduct } from "./productQuery";
import { useIdentityAction } from "../identity/action";
import { ActionFeedback, secondaryClass } from "../identity/controls";
import { useIdentityDraft } from "../identity/recovery";

export const productButtonClass =
  "inline-flex min-h-9 items-center justify-center gap-2 rounded-lg bg-[#075e48] px-3 py-2 text-sm font-semibold text-white shadow-sm hover:bg-[#064c3b] disabled:opacity-60";

type Props = {
  workspace: WorkspaceSummary;
  restored: boolean;
  onDismiss: () => void;
  accountId: string;
};

type Check = { kind: "required" } | { kind: "checked"; match?: ProductSummary };

function useProductSave({ workspace, accountId }: Props) {
  const mutation = useCreateProduct(accountId, workspace.id);
  const router = useRouter();
  const draft = useIdentityDraft("product-name");
  const { busy, feedback, run } = useIdentityAction();
  const [check, setCheck] = useState<Check>();
  const [invalid, setInvalid] = useState(false);
  const name = draft.value.trim();
  const preset = useIdentityDraft("product-background", "mountains");
  const background = zCardBackground.parse(preset.value);

  async function refresh() {
    // A lost response can follow a committed write. Only offer retry after a successful read.
    setCheck({ kind: "required" });
    const items = await mutation.refresh();
    const match = items.find((item) => item.name.toLowerCase() === name.toLowerCase());
    setCheck({ kind: "checked", match });
  }

  async function save() {
    let product: ProductSummary;
    try {
      const result = await mutation.run({ name, background });
      if (result === skipped) return false;
      product = result;
    } catch (error) {
      if (!(error instanceof ApiRequestError)) throw error;
      if (
        error.failure.kind === "rejected" &&
        error.code !== "unexpected" &&
        error.code !== "database_error"
      )
        throw error;
      await refresh();
      return false;
    }
    draft.clear();
    preset.clear();
    await router.navigate({
      to: "/workspaces/$workspaceId/products/$productId",
      params: { workspaceId: workspace.id, productId: product.id },
    });
    return true;
  }

  const canSubmit = !mutation.busy && !busy && !(check?.kind === "checked" && check.match);

  function submit() {
    if (!canSubmit) return;
    if (check?.kind === "required") {
      void run(refresh, "Could not refresh the product list.");
    } else if (!name) {
      setInvalid(true);
    } else {
      void run(save, "Could not create the product. Review the name and try again.");
    }
  }

  function edit(value: string) {
    draft.set(value);
    setInvalid(false);
    if (check?.kind === "checked") setCheck(undefined);
  }
  return {
    background,
    choose: preset.set,
    value: draft.value,
    edit,
    busy,
    feedback,
    check,
    invalid,
    canSubmit,
    submit,
  };
}

function SaveNotice({ check, workspaceId }: { check: Check; workspaceId: string }) {
  if (check.kind === "required")
    return <p role="alert">Could not confirm the save. Refresh the list before trying again.</p>;
  if (!check.match)
    return (
      <p role="alert">
        Could not confirm the save. The refreshed list has no product with that name. You can try
        again.
      </p>
    );
  return (
    <p role="alert">
      A product with this name is on the refreshed list. Open{" "}
      <Link
        className="font-medium underline"
        to="/workspaces/$workspaceId/products/$productId"
        params={{ workspaceId, productId: check.match.id }}
      >
        {check.match.name}
      </Link>{" "}
      or choose another name.
    </p>
  );
}

export function CreateProduct(props: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const { workspace, onDismiss, restored } = props;
  const { background, choose, value, edit, busy, feedback, check, invalid, canSubmit, submit } =
    useProductSave(props);
  const retryRead = check?.kind === "required";

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    input.current?.focus();
    return () => element?.close();
  }, []);

  function dismiss() {
    if (busy) return;
    dialog.current?.close();
    onDismiss();
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
      className="m-auto w-[calc(100%-28px)] max-w-[438px] rounded-2xl bg-white p-5 text-[#152f29] shadow-2xl backdrop:bg-[#162f28]/35 sm:p-7"
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
        className="space-y-5 text-sm wrap-anywhere"
      >
        <div>
          <div className="flex items-center justify-between">
            <h2 id={id} className="text-2xl font-semibold tracking-tight">
              New product
            </h2>
            <button
              type="button"
              aria-label="Close"
              disabled={busy}
              className="size-8 text-xl"
              onClick={dismiss}
            >
              ×
            </button>
          </div>
          <p className="mt-3 text-slate-600">
            Creating in <strong>{workspace.name}</strong>
          </p>
        </div>
        {restored && (
          <output className="block rounded-lg bg-[#ecf7f0] p-3 text-teal-900">
            ✓ Draft restored. Review the name before saving.
          </output>
        )}
        <div>
          <label className="block font-medium">
            Product name
            <input
              ref={input}
              value={value}
              onChange={(event) => edit(event.currentTarget.value)}
              maxLength={120}
              readOnly={busy || retryRead}
              aria-required="true"
              aria-invalid={invalid}
              aria-describedby={invalid ? id + "-error" : undefined}
              className="mt-2 block w-full rounded-md border border-[#c3d3ca] px-3 py-3 font-normal focus:border-teal-800 focus:ring-3 focus:ring-teal-100 focus:outline-hidden"
            />
          </label>
          {invalid && (
            <p id={id + "-error"} role="alert" className="mt-2 text-red-800">
              Enter a product name.
            </p>
          )}
        </div>
        <BackgroundPicker value={background} choose={choose} disabled={busy || retryRead} />
        {check && <SaveNotice check={check} workspaceId={workspace.id} />}
        {feedback && <ActionFeedback feedback={feedback} />}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" disabled={busy} className={secondaryClass} onClick={dismiss}>
            Cancel
          </button>
          <Button loading={busy} type="submit" className={productButtonClass} disabled={!canSubmit}>
            {retryRead ? "Refresh list" : "Create product"}
          </Button>
        </div>
      </form>
    </dialog>
  );
}

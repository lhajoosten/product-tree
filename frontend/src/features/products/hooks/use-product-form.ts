import { useAppForm, useStore } from "../../../core/form/use-app-form";
import { zCardBackground } from "../../../api/generated/zod.gen";
import { useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { ApiRequestError } from "../../../api/failure";
import type { ProductSummary, WorkspaceSummary } from "../../../api/generated/types.gen";
import { skipped } from "../../../core/query/query";
import { useProductCreation } from "./use-product-creation";
import { useIdentityAction } from "../../identity/hooks/use-identity-action";
import { useIdentityDraft } from "../../identity/hooks/use-identity-draft";

export type ProductFormOptions = {
  workspace: WorkspaceSummary;
  accountId: string;
};

export type ProductCheck = { kind: "required" } | { kind: "checked"; match?: ProductSummary };

export function useProductForm({ workspace, accountId }: ProductFormOptions) {
  const mutation = useProductCreation(accountId, workspace.id);
  const router = useRouter();
  const draft = useIdentityDraft("product-name");
  const { busy, feedback, run } = useIdentityAction();
  const [check, setCheck] = useState<ProductCheck>();

  const preset = useIdentityDraft("product-background", "mountains");
  const form = useAppForm({
    defaultValues: { name: draft.value, background: zCardBackground.parse(preset.value) },
    validators: {
      onSubmit: ({ value }) =>
        value.name.trim() ? undefined : { fields: { name: "Enter a product name." } },
    },
    onSubmit: () => submit(),
  });
  const { name: rawName, background } = useStore(form.store, (state) => state.values);
  const name = rawName.trim();
  const invalid = useStore(form.store, (state) => !!state.fieldMeta.name?.errors.length);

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

  async function submit() {
    if (!canSubmit) return;
    if (check?.kind === "required") {
      await run(refresh, "Could not refresh the product list.");
    } else {
      await run(save, "Could not create the product. Review the name and try again.");
    }
  }

  function edit(value: string) {
    draft.set(value);
    form.setFieldValue("name", value);
    if (check?.kind === "checked") setCheck(undefined);
  }
  return {
    background,
    choose: (next: typeof background) => {
      form.setFieldValue("background", next);
      preset.set(next);
    },
    value: rawName,
    edit,
    busy,
    feedback,
    check,
    invalid,
    canSubmit,
    form,
  };
}

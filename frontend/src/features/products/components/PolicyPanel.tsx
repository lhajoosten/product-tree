import { actionButton, controlInput } from "@/core/ui/controls";
import { useAppForm, useStore } from "@/core/form/use-app-form";
import { Button } from "@/core/ui/Button";
import { LoadingLayout } from "@/core/components/LoadingPage";
import { useState } from "react";
import { skipped } from "@/core/query/query";
import { usePolicy } from "@/features/products/hooks/use-policy";
import { usePolicyActions } from "@/features/products/hooks/use-policy-actions";
import type { Draft, PolicyVersion } from "@/api/generated/types.gen";
import type { PolicyPath } from "@/api/policy";
import { Select } from "@/core/ui/Select";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";
import { ActionFeedback } from "@/features/identity/components/controls";
import { PolicyFields } from "./PolicyFields";

type Props = { accountId: string; path: PolicyPath; owner: boolean; pbis: Draft[] };

export function PolicyPanel(props: Props) {
  const action = useIdentityAction();
  const [expanded, setExpanded] = useState(false);
  const query = usePolicy(props.accountId, props.path);
  const policy = expanded ? query.data : undefined;
  function open() {
    void action.run(async () => {
      await query.refetch({ throwOnError: true });
      setExpanded(true);
    }, "Could not load product policy.");
  }
  return (
    <section className="mt-6 space-y-4 rounded-xl border border-[#d7e4dc] p-4">
      <Button
        data-policy-trigger
        loading={action.busy}
        className={actionButton({ tone: "secondary" })}
        aria-expanded={!!policy}
        onClick={() => (policy ? setExpanded(false) : open())}
      >
        Product policy
      </Button>
      {action.busy && <LoadingLayout name="policy" message="Loading product policy…" />}
      {action.feedback && <ActionFeedback feedback={action.feedback} />}
      {policy && <PolicyForm {...props} policy={policy} saved={() => setExpanded(false)} />}
    </section>
  );
}

function PolicyForm({
  accountId,
  path,
  owner,
  pbis,
  policy,
  saved,
}: Props & { policy: PolicyVersion; saved: () => void }) {
  const mutations = usePolicyActions(accountId, path);
  const action = useIdentityAction();
  const defaults: { rules: PolicyVersion["rules"]; scope: "new" | "unfinished"; reason: string } = {
    rules: policy.rules,
    scope: "new",
    reason: "",
  };
  const form = useAppForm({ defaultValues: defaults, onSubmit: () => submit() });
  const { rules, scope, reason } = useStore(form.store, (state) => state.values);
  const [affected, setAffected] = useState<string[]>();
  const preview = scope === "unfinished" && !affected;
  const canSave =
    (scope === "new" || !!reason.trim()) && JSON.stringify(rules) !== JSON.stringify(policy.rules);
  async function submit() {
    if (!owner || !canSave) return;
    await action.run(async () => {
      const proposal = { revision: policy.revision, rules };
      if (preview) {
        const ids = await mutations.preview.run(proposal);
        if (ids !== skipped) setAffected(ids);
        return;
      }
      const result = await mutations.save.run({
        ...proposal,
        reason: reason.trim() || null,
        affected,
      });
      if (result !== skipped) saved();
    }, "Could not update the policy. Check the current rules before retrying.");
  }
  return (
    <form
      data-layout="policy"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <fieldset
        disabled={!owner || action.busy || mutations.preview.busy || mutations.save.busy}
        className="min-w-0 space-y-4"
      >
        <legend className="mb-3 font-semibold">
          Rules for new work · Revision {policy.revision}
        </legend>
        <PolicyFields
          rules={rules}
          change={(next) => {
            form.setFieldValue("rules", next);
            setAffected(undefined);
          }}
        />
        <p className="text-sm text-slate-600">
          All defined criteria must pass. Implementing pull requests must merge and pass provider
          checks. Dependency overrides always need another authorized human. Release authorization
          is separate from acceptance.
        </p>
        {owner && (
          <>
            <Select
              label="Apply changes to"
              value={scope}
              onValueChange={(value) => {
                form.setFieldValue("scope", value);
                setAffected(undefined);
              }}
              options={[
                { value: "new", label: "New work only" },
                { value: "unfinished", label: "New and unfinished work" },
              ]}
            />
            <label className="block text-sm font-medium">
              Reason for change
              <input
                required={scope === "unfinished"}
                maxLength={1000}
                className={controlInput()}
                value={reason}
                onChange={(event) => form.setFieldValue("reason", event.target.value)}
              />
            </label>
            {affected && <Impact ids={affected} pbis={pbis} />}
            <Button
              loading={action.pending === "submit"}
              className={actionButton()}
              disabled={!canSave}
            >
              {preview
                ? "Preview affected work"
                : affected
                  ? "Confirm policy change"
                  : "Save policy"}
            </Button>
          </>
        )}
      </fieldset>
      {action.feedback && (
        <ActionFeedback
          feedback={action.feedback}
          busy={action.busy}
          verify={() => void action.verify()}
        />
      )}
    </form>
  );
}

function Impact({ ids, pbis }: { ids: string[]; pbis: Draft[] }) {
  const names = new Map(pbis.map((item) => [item.id, item.name]));
  return (
    <output className="block rounded-lg bg-emerald-50 p-3 text-sm">
      <span>
        {ids.length} unfinished PBIs affected, including their tasks. Only changed rules apply.
      </span>
      <span className="block">
        {ids.map((id) => (
          <span className="block" key={id}>
            {names.get(id) ?? id}
          </span>
        ))}
      </span>
    </output>
  );
}

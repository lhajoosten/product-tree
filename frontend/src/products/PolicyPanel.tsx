import { Button } from "../components/Button";
import { LoadingLayout } from "../LoadingPage";
import { useState } from "react";
import { useRouter } from "@tanstack/react-router";
import type { Draft, PolicyVersion } from "../api/generated/types.gen";
import { previewPolicy, readPolicy, savePolicy, type PolicyPath } from "../api/policy";
import { Select } from "../components/Select";
import { useIdentityAction } from "../identity/action";
import { ActionFeedback, buttonClass, inputClass, secondaryClass } from "../identity/controls";
import { PolicyFields } from "./PolicyFields";

type Props = { path: PolicyPath; owner: boolean; pbis: Draft[] };

export function PolicyPanel(props: Props) {
  const action = useIdentityAction();
  const [policy, setPolicy] = useState<PolicyVersion>();
  function open() {
    void action.run(
      async () => setPolicy(await readPolicy(props.path)),
      "Could not load product policy.",
    );
  }
  return (
    <section className="mt-6 space-y-4 rounded-xl border border-[#d7e4dc] p-4">
      <Button
        data-policy-trigger
        loading={action.busy}
        className={secondaryClass}
        aria-expanded={!!policy}
        onClick={() => (policy ? setPolicy(undefined) : open())}
      >
        Product policy
      </Button>
      {action.busy && <LoadingLayout name="policy" message="Loading product policy…" />}
      {action.feedback && <ActionFeedback feedback={action.feedback} />}
      {policy && <PolicyForm {...props} policy={policy} saved={() => setPolicy(undefined)} />}
    </section>
  );
}

function PolicyForm({
  path,
  owner,
  pbis,
  policy,
  saved,
}: Props & { policy: PolicyVersion; saved: () => void }) {
  const router = useRouter();
  const action = useIdentityAction();
  const [rules, setRules] = useState(policy.rules);
  const [scope, setScope] = useState<"new" | "unfinished">("new");
  const [reason, setReason] = useState("");
  const [affected, setAffected] = useState<string[]>();
  const preview = scope === "unfinished" && !affected;
  const canSave =
    (scope === "new" || !!reason.trim()) && JSON.stringify(rules) !== JSON.stringify(policy.rules);
  function submit() {
    void action.run(
      async () => {
        const proposal = { revision: policy.revision, rules };
        if (preview) {
          setAffected(await previewPolicy(path, proposal));
          return;
        }
        await savePolicy(path, { ...proposal, reason: reason.trim() || null, affected });
        saved();
        await router.invalidate({ sync: true });
      },
      "Could not update the policy. Check the current rules before retrying.",
      preview ? {} : { success: "Policy saved." },
    );
  }
  return (
    <form
      data-layout="policy"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <fieldset disabled={!owner || action.busy} className="min-w-0 space-y-4">
        <legend className="mb-3 font-semibold">
          Rules for new work · Revision {policy.revision}
        </legend>
        <PolicyFields
          rules={rules}
          change={(next) => {
            setRules(next);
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
                setScope(value);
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
                className={inputClass}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            </label>
            {affected && <Impact ids={affected} pbis={pbis} />}
            <Button
              loading={action.pending === "submit"}
              className={buttonClass}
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

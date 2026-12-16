import type { ProductPolicy } from "../../../api/generated/types.gen";
import { Select } from "../../../core/components/Select";
import { inputClass } from "../../identity/lib/forms";

export function PolicyFields({
  rules,
  change,
}: {
  rules: ProductPolicy;
  change: (rules: ProductPolicy) => void;
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Select
        label="Estimate"
        value={rules.estimate}
        onValueChange={(estimate) => change({ ...rules, estimate })}
        options={[
          { value: "optional", label: "Optional" },
          { value: "before_planning", label: "Required before sprint planning" },
          { value: "before_execution", label: "Required before execution" },
        ]}
      />
      <Select
        label="Technical review"
        value={rules.review}
        onValueChange={(review) => change({ ...rules, review })}
        options={[
          { value: "required", label: "Required" },
          { value: "optional", label: "Optional" },
        ]}
      />
      <Select
        label="Acceptance criteria"
        value={rules.criteria}
        onValueChange={(criteria) => change({ ...rules, criteria })}
        options={[
          { value: "optional", label: "Optional" },
          { value: "before_execution", label: "Required before execution" },
          { value: "before_acceptance", label: "Required before acceptance" },
        ]}
      />
      <Select
        label="Criterion verification"
        value={rules.verification}
        onValueChange={(verification) => change({ ...rules, verification })}
        options={[
          { value: "manual_only", label: "Manual only" },
          { value: "manual_or_automated", label: "Manual or automated" },
          { value: "manual_and_automated", label: "Manual and automated where possible" },
        ]}
      />
      <Select
        label="Separation of duties"
        value={rules.separation}
        onValueChange={(separation) => change({ ...rules, separation })}
        options={[
          { value: "solo", label: "Solo" },
          { value: "independent", label: "Independent" },
        ]}
      />
      <Select
        label="Merged pull requests"
        value={rules.pull_requests}
        onValueChange={(pull_requests) => change({ ...rules, pull_requests })}
        options={[
          { value: "optional", label: "Optional with alternative evidence" },
          { value: "code_changes", label: "Required for code changes" },
          { value: "always", label: "Always required" },
        ]}
      />
      {(["approvals", "release_authorizations"] as const).map((field) => (
        <label key={field} className="text-sm font-medium">
          {field === "approvals" ? "Distinct human PBI approvers" : "Distinct Owners per release"}
          <input
            className={inputClass}
            required
            type="number"
            min={1}
            max={2147483647}
            value={rules[field] || ""}
            onChange={(event) => change({ ...rules, [field]: Number(event.target.value) })}
          />
        </label>
      ))}
    </div>
  );
}

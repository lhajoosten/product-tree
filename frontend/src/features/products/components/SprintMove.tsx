import { useId, useLayoutEffect, useRef, useState } from "react";
import type { Draft, SprintPlan } from "@/api/generated/types.gen";
import { Button } from "@/core/ui/Button";
import { actionButton } from "@/core/ui/controls";
import type { SprintChange } from "../hooks/use-sprint-membership";
import { needsPlanningEstimate } from "./Estimate";

type Props = {
  showSource?: boolean;
  item: Draft;
  source: SprintPlan;
  destination?: SprintPlan;
  busy: boolean;
  change: (request: SprintChange) => void;
};

type Transfer = { source: SprintPlan; destination: SprintPlan };

function transferLabel(item: Draft, source: SprintPlan, destination: SprintPlan) {
  return "Move " + item.name + " from " + source.name + " to " + destination.name;
}

export function TransferConfirmation({
  item,
  transfer,
  change,
  close,
  busy,
}: {
  item: Draft;
  transfer: Transfer;
  change: Props["change"];
  close: () => void;
  busy: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const title = useId();
  const { source, destination } = transfer;
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={title}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        close();
      }}
      className="fixed inset-0 m-auto max-h-[90dvh] w-[calc(100vw-2rem)] max-w-md overflow-auto rounded-xl border border-divider bg-raised p-5 text-left text-sm text-foreground shadow-xl backdrop:bg-scrim"
    >
      <h2 className="text-lg font-semibold wrap-anywhere" id={title}>
        {transferLabel(item, source, destination)}?
      </h2>
      <p className="my-4 text-muted">
        The PBI will leave its current sprint and join the selected one. Release and backlog
        priority stay the same.
      </p>
      <div className="flex flex-wrap justify-end gap-3">
        <button type="button" className={actionButton({ tone: "secondary" })} onClick={close}>
          Cancel
        </button>
        <Button
          type="button"
          className={actionButton()}
          disabled={busy || needsPlanningEstimate(item)}
          onClick={() => {
            close();
            change({ id: item.id, source: source.id, sprint: destination.id });
          }}
        >
          Move PBI
        </Button>
      </div>
    </dialog>
  );
}

export function SprintMove({ item, source, destination, busy, change, showSource }: Props) {
  const [transfer, setTransfer] = useState<Transfer>();
  const label = destination ? transferLabel(item, source, destination) : "Move to sprint";
  return (
    <>
      <Button
        type="button"
        aria-haspopup="dialog"
        className={actionButton({ tone: "secondary" })}
        aria-label={label}
        disabled={busy || !destination || needsPlanningEstimate(item)}
        onClick={() => {
          if (destination) setTransfer({ source, destination });
        }}
      >
        {showSource ? "Move from " + source.name : "Move"}
      </Button>
      {transfer && (
        <TransferConfirmation
          item={item}
          busy={busy}
          change={change}
          close={() => setTransfer(undefined)}
          transfer={transfer}
        />
      )}
    </>
  );
}

import { useNavigate } from "@tanstack/react-router";
import { useEffectEvent, useLayoutEffect, useRef } from "react";
import type { Draft, TreeSnapshot } from "../api/generated/types.gen";
import { buttonClass } from "../identity/controls";

type Props = {
  item: Draft;
  tree: TreeSnapshot;
  byProduct: boolean;
  position: number;
  count: number;
  onDismiss: () => void;
};

export function PbiInspector({ item, tree, byProduct, position, count, onDismiss }: Props) {
  const navigate = useNavigate({ from: "/workspaces/$workspaceId/products/$productId" });
  const dialog = useRef<HTMLDialogElement>(null);
  const dismiss = useEffectEvent(onDismiss);
  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return undefined;
    // Keep the list interactive beside the panel, but trap focus when it covers the list.
    const narrow = window.matchMedia("(width < 48rem)");
    const present = () => {
      element.close();
      if (narrow.matches) element.showModal();
      else element.show();
    };
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape" && !event.defaultPrevented && !narrow.matches) dismiss();
    }
    present();
    narrow.addEventListener("change", present);
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("keydown", escape);
      narrow.removeEventListener("change", present);
      element.close();
    };
  }, []);
  const feature = tree.features.find((f) => f.id === item.feature_id);
  const epic = tree.epics.find((e) => e.id === feature?.epic_id);
  const release = tree.releases.find((r) => r.id === item.release_id);
  async function openFull() {
    const prefix = byProduct ? "product" : (item.release_id ?? "unscheduled");
    await navigate({ search: {}, hash: prefix + "/pbi/" + item.id });
    window.scrollTo({ top: 0 });
  }
  return (
    <dialog
      ref={dialog}
      aria-labelledby="inspected-title"
      onCancel={onDismiss}
      className="fixed inset-y-0 right-0 left-auto z-30 m-0 h-dvh max-h-none w-full max-w-full overflow-y-auto overscroll-contain border-l border-[#d7e4dc] bg-white text-[#112d36] shadow-2xl md:w-[min(24rem,40vw)]"
    >
      <div className="flex items-center justify-between border-b border-[#d7e4dc] bg-[#f5f9f6] px-5 py-3">
        <span className="text-sm font-semibold text-teal-900">PBI details</span>
        <button
          aria-label="Close details"
          className="grid size-9 place-items-center rounded-lg hover:bg-emerald-100"
          onClick={onDismiss}
        >
          <svg
            aria-hidden="true"
            width="18"
            height="18"
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
          >
            <path d="M4 4l12 12M16 4 4 16" />
          </svg>
        </button>
      </div>
      <div className="p-6 wrap-anywhere">
        <span className="rounded-md bg-[#e8f3ec] px-2 py-1 text-xs font-medium text-teal-900">
          Draft
        </span>
        <h2 id="inspected-title" className="mt-3 text-2xl font-semibold tracking-tight">
          {item.name}
        </h2>
        <dl className="my-6 grid grid-cols-[auto_1fr] gap-x-5 gap-y-4 border-y border-[#d7e4dc] py-5 text-sm [&_dt]:text-slate-600 [&_dd]:font-medium">
          <dt>Epic</dt>
          <dd>{epic?.name}</dd>
          <dt>Feature</dt>
          <dd>{feature?.name}</dd>
          <dt>Release</dt>
          <dd>{release?.name ?? "Unscheduled"}</dd>
          <dt>List position</dt>
          <dd>
            {position} of {count}
          </dd>
        </dl>
        <button className={buttonClass} onClick={() => void openFull()}>
          Open full PBI <span aria-hidden="true">→</span>
        </button>
      </div>
    </dialog>
  );
}

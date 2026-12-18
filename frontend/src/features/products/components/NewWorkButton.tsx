import { Plus } from "@/core/icons";

type Props = {
  label: "Capture idea" | "New feature" | "New epic" | "New PBI" | "New release" | "New sprint";
  onClick: () => void;
};

export function NewWorkButton({ label, onClick }: Props) {
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      className="inline-flex min-h-10 shrink-0 items-center justify-center gap-2 rounded-lg bg-brand px-3 py-2 text-sm font-semibold text-on-action hover:bg-brand-hover"
      onClick={onClick}
    >
      <Plus size={16} aria-hidden="true" />
      {label}
    </button>
  );
}

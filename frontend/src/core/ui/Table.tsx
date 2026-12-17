import type { ReactNode } from "react";
export function Table({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="max-w-full overflow-x-auto rounded-xl border border-divider bg-raised">
      <table
        aria-label={label}
        className="w-full table-fixed [&_thead]:bg-inset [&_th]:font-medium [&_th]:text-muted [&_td]:px-2 [&_th]:px-2 [&_tbody_tr:last-child]:border-none [&_tbody_tr:hover]:bg-hover text-left text-sm wrap-anywhere [&_td]:py-3 [&_th]:py-2 [&_tr]:border-b [&_tr]:border-divider"
      >
        {children}
      </table>
    </div>
  );
}

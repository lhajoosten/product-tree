import type { ReactNode } from "react";
export function Table({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="max-w-full overflow-x-auto">
      <table
        aria-label={label}
        className="w-full table-fixed border-y border-divider text-left text-sm wrap-anywhere [&_td]:py-3 [&_th]:py-2 [&_tr]:border-b [&_tr]:border-divider"
      >
        {children}
      </table>
    </div>
  );
}

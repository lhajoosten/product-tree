import { FlexRender } from "@tanstack/react-table";
import { Table } from "@/core/ui/Table";
import type { AppTable } from "./use-app-table";

type Props<T extends object> = {
  label: string;
  table: AppTable<T>;
  loading?: boolean;
  error?: string;
  empty?: string;
};
const directions = { asc: "ascending", desc: "descending" } as const;

function Headers<T extends object>({ table }: { table: AppTable<T> }) {
  return (
    <thead>
      {table.getHeaderGroups().map((group) => (
        <tr key={group.id}>
          {group.headers.map((header) => {
            const { column } = header;
            const sorted = column.getIsSorted();
            const content = <FlexRender header={header} />;
            return (
              <th
                key={header.id}
                colSpan={header.colSpan}
                scope={header.colSpan > 1 ? "colgroup" : "col"}
                aria-sort={sorted ? directions[sorted] : undefined}
              >
                {header.isPlaceholder ? null : column.getCanSort() ? (
                  <button
                    type="button"
                    className="rounded px-1 hover:underline"
                    onClick={column.getToggleSortingHandler()}
                  >
                    {content}
                    <span aria-hidden="true">
                      {sorted === "asc" ? " ↑" : sorted === "desc" ? " ↓" : " ↕"}
                    </span>
                  </button>
                ) : (
                  content
                )}
              </th>
            );
          })}
        </tr>
      ))}
    </thead>
  );
}

export function DataTable<T extends object>({
  label,
  table,
  loading,
  error,
  empty = "No entries.",
}: Props<T>) {
  if (error) return <p role="alert">{error}</p>;
  if (loading) return <output>Loading {label}…</output>;
  if (!table.options.data.length) return <output>{empty}</output>;
  const rows = table.getRowModel().rows;
  const filter: unknown = table.state.globalFilter;
  return (
    <>
      {table.options.enableGlobalFilter && (
        <label className="block text-sm">
          Filter {label}
          <input
            type="search"
            className="block w-full rounded border border-divider p-2"
            value={typeof filter === "string" ? filter : ""}
            onChange={(event) => table.setGlobalFilter(event.target.value)}
          />
        </label>
      )}
      {rows.length ? (
        <Table label={label}>
          <Headers table={table} />
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                {row.getAllCells().map((cell) => (
                  <td key={cell.id}>
                    <FlexRender cell={cell} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </Table>
      ) : (
        <output>No matching entries.</output>
      )}
      {!table.options.manualPagination && table.getPageCount() > 1 && (
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            disabled={!table.getCanPreviousPage()}
            onClick={() => table.previousPage()}
          >
            Previous
          </button>
          <output>
            Page {table.state.pagination.pageIndex + 1} of {table.getPageCount()}
          </output>
          <button type="button" disabled={!table.getCanNextPage()} onClick={() => table.nextPage()}>
            Next
          </button>
        </div>
      )}
    </>
  );
}

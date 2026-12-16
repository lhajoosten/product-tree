import { useEffect } from "react";
import {
  createColumnHelper,
  createSortedRowModel,
  createFilteredRowModel,
  createPaginatedRowModel,
  rowSortingFeature,
  globalFilteringFeature,
  columnFilteringFeature,
  rowPaginationFeature,
  rowSelectionFeature,
  filterFn_includesString,
  sortFn_text,
  sortFn_basic,
  sortFn_alphanumeric,
  sortFn_datetime,
  tableFeatures,
  useTable,
  type TableOptions,
} from "@tanstack/react-table";

const features = tableFeatures({
  rowSortingFeature,
  globalFilteringFeature,
  columnFilteringFeature,
  rowPaginationFeature,
  rowSelectionFeature,
  sortedRowModel: createSortedRowModel(),
  filteredRowModel: createFilteredRowModel(),
  paginatedRowModel: createPaginatedRowModel(),
  filterFns: { includesString: filterFn_includesString },
  sortFns: {
    text: sortFn_text,
    basic: sortFn_basic,
    alphanumeric: sortFn_alphanumeric,
    datetime: sortFn_datetime,
  },
});

export function columnsFor<T extends object>() {
  return createColumnHelper<typeof features, T>();
}

type Options<T extends object> = {
  data: T[];
  columns: TableOptions<typeof features, T>["columns"];
  getRowId: (row: T) => string;
  sorting?: boolean;
  filtering?: boolean;
  pageSize?: number;
  selection?: boolean;
};

export function useAppTable<T extends object>({
  data,
  columns,
  getRowId,
  sorting = false,
  filtering = false,
  pageSize,
  selection = false,
}: Options<T>) {
  if (pageSize !== undefined && (!Number.isSafeInteger(pageSize) || pageSize < 1))
    throw new RangeError("Page size must be a positive integer.");
  const table = useTable<typeof features, T>({
    features,
    data,
    columns,
    getRowId,
    enableSorting: sorting,
    enableMultiSort: false,
    enableGlobalFilter: filtering,
    enableColumnFilters: false,
    globalFilterFn: "includesString",
    enableRowSelection: selection,
    manualPagination: pageSize === undefined,
    initialState: { pagination: { pageIndex: 0, pageSize: pageSize ?? 10 } },
  });
  useEffect(() => {
    if (pageSize !== undefined && table.state.pagination.pageSize !== pageSize)
      table.setPageSize(pageSize);
  }, [table, pageSize]);
  return table;
}
export type AppTable<T extends object> = ReturnType<typeof useAppTable<T>>;

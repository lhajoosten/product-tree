import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, expectTypeOf, test } from "vitest";
import { columnsFor, useAppTable } from "./use-app-table";
import { DataTable } from "./DataTable";
type Person = { id: string; name: string };
const column = columnsFor<Person>();
const columns = column.columns([
  column.accessor("name", {
    header: "Name",
    cell: (info) => {
      expectTypeOf(info.getValue()).toEqualTypeOf<string>();
      return info.getValue();
    },
  }),
  column.display({
    id: "select",
    header: "Include",
    cell: ({ row }) => (
      <input
        type="checkbox"
        aria-label={row.original.name}
        checked={row.getIsSelected()}
        onChange={() => row.toggleSelected()}
      />
    ),
  }),
]);
const data = [
  { id: "b", name: "Bea" },
  { id: "a", name: "Ada" },
];
function Example({
  people = data,
  pageSize,
  loading,
  error,
}: {
  people?: Person[];
  pageSize?: number;
  loading?: boolean;
  error?: string;
}) {
  const table = useAppTable({
    data: people,
    getRowId: (person) => person.id,
    columns,
    sorting: true,
    selection: true,
    filtering: true,
    pageSize,
  });
  return <DataTable label="People" table={table} loading={loading} error={error} />;
}
test("sorts by keyboard, retains selection by ID on refresh and leaves source order intact", async () => {
  const user = userEvent.setup();
  const { rerender } = render(<Example />);
  expect(screen.getAllByRole("row")[1]).toHaveTextContent("Bea");
  await user.click(screen.getByRole("checkbox", { name: "Bea" }));
  const sort = screen.getByRole("button", { name: "Name" });
  sort.focus();
  await user.keyboard("{Enter}");
  expect(screen.getByRole("columnheader", { name: "Name" })).toHaveAttribute(
    "aria-sort",
    "ascending",
  );
  expect(screen.getAllByRole("row")[1]).toHaveTextContent("Ada");
  rerender(<Example people={[data[1], { id: "b", name: "Belle" }]} />);
  expect(screen.getByRole("checkbox", { name: "Belle" })).toBeChecked();
  expect(data.map((person) => person.name)).toEqual(["Bea", "Ada"]);
});
test("distinguishes loading, error, empty and filtered results and paginates on request", async () => {
  const user = userEvent.setup();
  const { rerender } = render(<Example loading />);
  expect(screen.getByRole("status")).toHaveTextContent("Loading People");
  rerender(<Example error="Could not load people" />);
  expect(screen.getByRole("alert")).toHaveTextContent("Could not load");
  rerender(<Example people={[]} />);
  expect(screen.getByRole("status")).toHaveTextContent("No entries");
  rerender(<Example pageSize={1} />);
  await user.click(screen.getByRole("button", { name: "Next" }));
  expect(screen.getByText("Ada")).toBeVisible();
  const filter = screen.getByRole("searchbox");
  await user.type(filter, "xyz");
  expect(await screen.findByText("No matching entries.")).toBeVisible();
  await user.clear(filter);
  await user.type(filter, "bea");
  expect(await screen.findByText("Bea")).toBeVisible();
});

test("shows the full server order with no client controls by default", () => {
  const people = Array.from({ length: 12 }, (_, i) => ({ id: String(i), name: String(12 - i) }));
  const names = column.columns([column.accessor("name", { header: "Name" })]);
  function Directory() {
    const table = useAppTable({ data: people, columns: names, getRowId: (person) => person.id });
    return <DataTable label="Directory" table={table} />;
  }
  render(<Directory />);
  expect(screen.getByRole("table", { name: "Directory" })).toBeVisible();
  expect(screen.getAllByRole("cell").map((cell) => cell.textContent)).toEqual(
    people.map((person) => person.name),
  );
  expect(screen.queryByRole("searchbox")).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
});

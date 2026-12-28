import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import type { TreeSnapshot } from "@/api/generated/types.gen";
import { useTreeSelection } from "../hooks/use-tree-selection";
import { useWorkSelection } from "../hooks/use-work-selection";
import { usePbiInspection } from "../hooks/use-pbi-inspection";
import { WorkSelectionContext } from "../lib/work-selection";
import { useProductCommand } from "../hooks/use-product-command";
import { useListNavigation } from "../hooks/use-list-navigation";
import { ListContext } from "../lib/list-origin";
import { productViews } from "../lib/product-commands";
import { useWorkScroll } from "../hooks/use-work-scroll";

const router = vi.hoisted(() => ({
  location: { hash: "product" },
  search: { view: "backlog", board: false },
  navigate: vi.fn<(options: unknown) => void>(),
}));
vi.mock("@tanstack/react-router", () => ({
  useSearch: () => router.search,
  useNavigate: () => router.navigate,
  useRouterState: ({ select }: { select: (state: typeof router) => unknown }) => select(router),
}));

const product = { id: "p", name: "Product Tree" };
const tree: TreeSnapshot = {
  background: "mountains",
  icon: "leaf",
  releases: [{ id: "a", name: "Winter" }],
  epics: [{ id: "e", name: "Delivery", release_ids: ["a"] }],
  features: [{ id: "f", name: "Verification", epic_id: "e", release_ids: ["a"] }],
  pbis: [
    { id: "logs", name: "Attach verification logs", feature_id: "f", priority: 2, release_id: "a" },
    { id: "tests", name: "Review test results", feature_id: "f", priority: 1, release_id: null },
  ],
};

beforeEach(() => {
  router.navigate.mockClear();
  router.location.hash = "product";
  router.search = { view: "backlog", board: false };
});

test("inspecting a row expands its tree path without changing branch or history", () => {
  router.location.hash = "product/epic/e";
  const { result } = renderHook(() => useTreeSelection(product, tree, false, true));
  act(() => result.current.work.select("logs"));
  expect(result.current.current.key).toBe("product/epic/e");
  expect(result.current.activeKey).toBe("product/pbi/logs");
  expect(result.current.opened.has("product/feature/f")).toBe(true);
  act(() => result.current.toggle("product/feature/f"));
  expect(result.current.opened.has("product/feature/f")).toBe(false);
  act(() => result.current.group("release"));
  expect(result.current.activeKey).toBe("a/pbi/logs");
  expect(result.current.opened.has("a/feature/f")).toBe(true);
  expect(router.navigate).not.toHaveBeenCalled();
});

test("full item bookmarks win on Back, while a changed snapshot cannot show a removed ID", () => {
  router.location.hash = "a/pbi/logs";
  const { result, rerender } = renderHook(
    ({ snapshot, list }) => useTreeSelection(product, snapshot, false, list),
    { initialProps: { snapshot: tree, list: false } },
  );
  expect(result.current.work.id).toBe("logs");
  router.location.hash = "product/feature/f";
  rerender({ snapshot: tree, list: true });
  expect(result.current.work.id).toBe("logs");
  act(() => result.current.work.select("tests"));
  expect(result.current.work.id).toBe("tests");
  router.location.hash = "a/pbi/logs";
  rerender({ snapshot: tree, list: false });
  expect(result.current.work.id).toBe("logs");
  rerender({ snapshot: tree, list: true });
  act(() => result.current.work.clear());
  expect(result.current.work.id).toBeUndefined();
  expect(result.current.current.id).toBe("logs");
  act(() => result.current.work.select("logs"));
  rerender({ snapshot: { ...tree, pbis: [] }, list: true });
  expect(result.current.work.id).toBeUndefined();
});

function Inspector() {
  const { id } = useWorkSelection();
  const { inspection, select } = usePbiInspection(tree.pbis);
  return (
    <>
      <button
        type="button"
        onClick={(event) => select({ id: "logs", opener: event.currentTarget })}
      >
        Inspect
      </button>
      {inspection && (
        <button type="button" onClick={inspection.onDismiss}>
          Dismiss
        </button>
      )}
      <output>{id}</output>
    </>
  );
}

function Visit({ mode }: { mode: string }) {
  const { work } = useTreeSelection(product, tree, false, true);
  return (
    <WorkSelectionContext value={work}>
      <Inspector key={mode} />
    </WorkSelectionContext>
  );
}

test("view changes keep only the ID, never the open dialog or another product's selection", () => {
  const { rerender } = render(<Visit key="first" mode="list" />);
  fireEvent.click(screen.getByText("Inspect"));
  fireEvent.click(screen.getByText("Dismiss"));
  expect(screen.getByRole("status")).toHaveTextContent("logs");
  fireEvent.click(screen.getByText("Inspect"));
  rerender(<Visit key="first" mode="board" />);
  expect(screen.queryByText("Dismiss")).toBeNull();
  expect(screen.getByRole("status")).toHaveTextContent("logs");
  rerender(<Visit key="next" mode="board" />);
  expect(screen.getByRole("status")).toBeEmptyDOMElement();
});

test("switching modes reveals the selected card once and restores the original list offset", () => {
  render(
    <section data-product-content aria-label="Content">
      <article data-work-id="logs" />
    </section>,
  );
  const region = screen.getByRole("region");
  const reveal = vi.fn<() => void>();
  screen.getByRole("article").scrollIntoView = reveal;
  router.search.view = "sprint";
  const { rerender } = renderHook(() => useWorkScroll("product", "logs"));
  region.scrollTop = 320;
  fireEvent.scroll(region);
  router.search.board = true;
  rerender();
  expect(reveal).toHaveBeenCalledTimes(2);
  region.scrollTop = 20;
  fireEvent.scroll(region);
  router.search.board = false;
  rerender();
  expect(region.scrollTop).toBe(320);
  expect(reveal).toHaveBeenCalledTimes(2);
});

function Actions() {
  const commands = useProductCommand();
  return (
    <>
      <button type="button" onClick={() => commands.openWork("product/pbi/logs")}>
        Open full item
      </button>
      <button type="button" onClick={() => commands.open(productViews[3])}>
        Sprints
      </button>
    </>
  );
}

function Header() {
  const navigation = useListNavigation();
  return (
    <ListContext value={navigation}>
      <Actions />
    </ListContext>
  );
}

test("a full item opened from a filtered list returns to its branch via the header", () => {
  router.location.hash = "product/feature/f";
  const { rerender } = render(<Header />);
  fireEvent.click(screen.getByText("Open full item"));
  expect(router.navigate).toHaveBeenLastCalledWith(
    expect.objectContaining({ hash: "product/pbi/logs" }),
  );
  router.location.hash = "product/pbi/logs";
  router.search.view = "";
  rerender(<Header />);
  fireEvent.click(screen.getByText("Sprints"));
  expect(router.navigate).toHaveBeenLastCalledWith(
    expect.objectContaining({ hash: "product/feature/f" }),
  );
});

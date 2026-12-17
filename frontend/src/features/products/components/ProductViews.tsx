import { useNavigate, useSearch, useRouterState } from "@tanstack/react-router";
import { Compass, ListOrdered, Package, Columns3, Plus, ChevronDown } from "@/core/icons";
import { Dropdown } from "@/core/ui/Dropdown";
import { CreationMenu } from "./CreationMenu";

const destinations = [
  ["Overview", undefined, Compass],
  ["Backlog", "backlog", ListOrdered],
  ["Releases", "releases", Package],
  ["Sprints", "sprint", Columns3],
] as const;

export function ProductViews() {
  const navigate = useNavigate({ from: "/workspaces/$workspaceId/products/$productId" });
  const { view } = useSearch({ from: "/workspaces/$workspaceId_/products/$productId" });
  const hash = useRouterState({ select: (state) => state.location.hash });
  return (
    <nav
      aria-label="Product views"
      className="flex items-stretch justify-center gap-1 self-stretch max-lg:col-span-full max-lg:row-start-2 sm:gap-2"
    >
      {destinations.map(([name, value, Icon]) => (
        <button
          key={name}
          type="button"
          className="flex min-h-11 items-center justify-center gap-1.5 border-b-2 border-transparent px-1 text-[13px] text-muted hover:text-action aria-pressed:border-focus aria-pressed:text-selection-ink aria-pressed:font-semibold max-[540px]:flex-col max-[540px]:gap-1 max-[540px]:px-2 max-[540px]:py-2 max-[540px]:text-xs sm:px-2 sm:text-sm xl:px-3"
          aria-pressed={view === value}
          onClick={() => {
            if (view === value && (value !== undefined || !hash || hash === "product")) return;
            void navigate({
              search: ({ sprint, planning, board }) => ({ view: value, sprint, planning, board }),
              hash: value === undefined ? "product" : true,
              resetScroll: false,
            });
          }}
        >
          <Icon size={16} aria-hidden="true" />
          {name}
        </button>
      ))}
    </nav>
  );
}

export function CreateWorkMenu({ workspaceId }: { workspaceId: string }) {
  return (
    <Dropdown
      label="Create work"
      trigger={
        <>
          <Plus className="text-link" size={18} aria-hidden="true" />
          <span className="hidden sm:inline lg:max-xl:hidden">Create</span>
          <ChevronDown className="hidden sm:inline lg:max-xl:hidden" size={14} aria-hidden="true" />
        </>
      }
      panelClassName="w-[min(22rem,calc(100%-2rem))] top-15 sm:top-16 right-4 sm:right-8"
    >
      <CreationMenu workspaceId={workspaceId} />
    </Dropdown>
  );
}

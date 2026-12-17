import { Avatar } from "@/core/ui/Avatar";
import { tv } from "tailwind-variants";
import type { ReactNode } from "react";
import {
  UserRound,
  LogOut,
  Layers,
  Box,
  ChevronDown,
  ChevronRight,
  SlidersHorizontal,
  Users,
} from "@/core/icons";
import { Button } from "@/core/ui/Button";
import { Link, useLinkProps } from "@tanstack/react-router";
import { Dropdown } from "@/core/ui/Dropdown";
import { AppearanceSelect } from "@/core/components/Appearance";
import { Brand } from "@/core/components/App";
import type { SessionSummary, WorkspaceSummary } from "@/api/generated/types.gen";
import { logout } from "@/api/identity";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";
import { ActionFeedback } from "./controls";

export function WorkspaceLinks({ workspaces }: { workspaces: WorkspaceSummary[] }) {
  return (
    <ul className="divide-y divide-divider overflow-hidden rounded-xl border border-divider bg-raised">
      {workspaces.map((workspace) => (
        <li key={workspace.id}>
          <Link
            to="/workspaces/$workspaceId"
            params={{ workspaceId: workspace.id }}
            className="flex items-center gap-3 px-3 py-3 text-[15px] font-semibold hover:bg-hover"
          >
            <span
              aria-hidden="true"
              className="grid size-9 shrink-0 place-items-center rounded-lg bg-badge text-link"
            >
              {Array.from(workspace.name)[0]}
            </span>
            <span className="wrap-anywhere">{workspace.name}</span>
            <span className="ml-auto text-sm font-normal capitalize text-muted">
              {workspace.role}
            </span>
            <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted" />
          </Link>
        </li>
      ))}
    </ul>
  );
}

function Account({
  session,
  workspace,
  inProduct,
}: {
  session: SessionSummary;
  workspace?: WorkspaceSummary;
  inProduct: boolean;
}) {
  const { name } = session.account;
  const alternatives = session.workspaces.filter((item) => item.id !== workspace?.id);
  const { busy, feedback, run } = useIdentityAction();
  return (
    <div className="ml-auto min-w-0 max-w-full">
      <Dropdown
        panelClassName="top-15 sm:top-16 right-4 sm:right-8 w-[min(22rem,calc(100%-2rem))]"
        label={
          workspace
            ? `Account, ${name}, ${workspace.role} in ${workspace.name}`
            : `Account, ${name}`
        }
        trigger={
          <>
            <Avatar name={name} />
            <span className="min-w-0 text-left">
              <span className="block truncate font-semibold max-w-48">{name}</span>
              {workspace && (
                <span className="block truncate text-xs text-muted max-w-48">{workspace.name}</span>
              )}
            </span>
            {workspace && (
              <span className="shrink-0 rounded-full bg-selection px-2 py-1 text-xs font-medium text-selection-ink capitalize">
                {workspace.role}
              </span>
            )}
            <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted" />
          </>
        }
      >
        <p className="px-2 pt-1 font-semibold wrap-anywhere">{name}</p>
        <Link
          to="/profile"
          state={{ fromAccountMenu: true }}
          className="flex items-center gap-2 min-h-11 rounded-lg px-2 hover:bg-hover aria-[current=page]:hidden"
        >
          <UserRound aria-hidden="true" size={16} />
          My profile
        </Link>
        {workspace && (
          <section aria-label="Switch workspace" className="border-y border-divider py-2">
            <p className="px-2 text-xs text-muted">Current workspace</p>
            <p className="px-2 py-1 font-semibold wrap-anywhere">{workspace.name}</p>
            {inProduct && <Destinations workspace={workspace} active="products" />}
            {alternatives.length > 0 && (
              <>
                <p className="px-2 mt-2 mb-1 text-xs text-muted">Switch workspace</p>
                <WorkspaceLinks workspaces={alternatives} />
              </>
            )}
            <Link
              className="flex items-center gap-2 min-h-11 rounded-lg px-2 text-link hover:bg-hover"
              to="/"
            >
              <Layers aria-hidden="true" size={16} />
              All workspaces
            </Link>
          </section>
        )}
        <div className="px-2 py-3 mb-1 border-b border-divider">
          <AppearanceSelect />
        </div>
        <Button
          loading={busy}
          type="button"
          className="flex w-full items-center gap-2 min-h-11 rounded-lg px-2 text-left hover:bg-hover"
          onClick={() =>
            void run(async () => {
              await logout();
              // Drop private route caches and drafts when leaving the account.
              window.location.replace("/");
            }, "Could not sign out. Try again.")
          }
        >
          <LogOut aria-hidden="true" size={16} />
          Sign out
        </Button>

        {feedback && <ActionFeedback feedback={feedback} />}
      </Dropdown>
    </div>
  );
}

type Destination = "products" | "members" | "settings";
type Selection = { workspace: WorkspaceSummary; active: Destination };
const labels = { products: "Products", members: "Members", settings: "Settings" };
const icons = { products: Box, members: Users, settings: SlidersHorizontal };
// Products is also highlighted inside a product, where the link must still navigate.
function skipCurrentDestination(event: React.MouseEvent<HTMLAnchorElement>) {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  if (event.currentTarget.href === window.location.href) event.preventDefault();
}

function DestinationLink({ workspace, active, tab }: Selection & { tab: Destination }) {
  const TabIcon = icons[tab];
  const props = useLinkProps({
    to: "/workspaces/$workspaceId",
    params: { workspaceId: workspace.id },
    search: tab === "products" ? {} : { tab },
    onClick: skipCurrentDestination,
  });
  // Mark only the authorized view on screen, even during pending navigation or a role change.
  return (
    <a
      {...props}
      aria-current={active === tab ? "page" : undefined}
      className="flex min-h-[46px] items-center gap-1 border-b-2 border-transparent hover:text-action aria-[current=page]:border-focus aria-[current=page]:font-semibold aria-[current=page]:text-selection-ink sm:gap-2"
    >
      <TabIcon aria-hidden="true" className="hidden size-4 min-[360px]:block" strokeWidth="1.6" />
      {labels[tab]}
    </a>
  );
}

function Destinations({ workspace, active }: Selection) {
  const tabs: Destination[] = ["products"];
  if (workspace.role === "owner") tabs.push("members");
  if (workspace.role !== "viewer") tabs.push("settings");
  return (
    <nav
      aria-label="Workspace"
      className="flex justify-center max-lg:col-span-full max-lg:row-start-2"
    >
      <div className="flex flex-wrap justify-center gap-x-4 sm:gap-6">
        {tabs.map((tab) => (
          <DestinationLink key={tab} tab={tab} active={active} workspace={workspace} />
        ))}
      </div>
    </nav>
  );
}

const headerBar = tv({
  base: "relative min-h-15 w-full items-center gap-x-1 px-4 sm:min-h-16 sm:gap-x-2 sm:px-8",
  variants: {
    workspace: {
      false: "flex justify-between",
      true: "grid grid-cols-[auto_minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]",
    },
  },
});

export function Navigation({
  session,
  selection,
  productViews,
}: {
  productViews?: ReactNode;
  session: SessionSummary;
  selection?: Selection;
}) {
  const workspace = selection?.workspace;
  return (
    <header className="border-b border-divider bg-header text-sm font-medium">
      <div className={headerBar({ workspace: !!workspace })}>
        <div className="flex items-center">
          <Link
            to="/"
            onClick={skipCurrentDestination}
            aria-label="Home"
            className="shrink-0"
            activeOptions={{ exact: true }}
          >
            <Brand compact />
          </Link>
        </div>
        {productViews ?? (selection && <Destinations {...selection} />)}
        <Account session={session} workspace={workspace} inProduct={!!productViews} />
      </div>
    </header>
  );
}

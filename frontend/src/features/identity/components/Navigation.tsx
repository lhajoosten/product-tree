import { tv } from "tailwind-variants";
import type { ReactNode } from "react";
import { Box, ChevronDown, ChevronRight, SlidersHorizontal, Users } from "@/core/icons";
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
    <ul className="divide-y divide-divider border-y border-divider">
      {workspaces.map((workspace) => (
        <li key={workspace.id}>
          <Link
            to="/workspaces/$workspaceId"
            params={{ workspaceId: workspace.id }}
            className="flex items-center gap-3 py-4 text-[15px] font-semibold hover:bg-hover"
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

export function Avatar({ name }: { name: string }) {
  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => Array.from(part)[0])
    .join("")
    .toUpperCase();
  return (
    <span
      aria-hidden="true"
      className="grid size-8 place-items-center rounded-full bg-badge text-xs"
    >
      {initials}
    </span>
  );
}

function Account({ name, workspace }: { name: string; workspace?: WorkspaceSummary }) {
  const { busy, feedback, run } = useIdentityAction();
  return (
    <div className="ml-auto shrink-0">
      <Dropdown
        panelClassName="top-15 sm:top-16 right-[max(1rem,50%-34rem)] w-48"
        label={
          workspace
            ? `Account, ${name}, ${workspace.role} in ${workspace.name}`
            : `Account, ${name}`
        }
        trigger={
          <>
            <Avatar name={name} />{" "}
            <span className="hidden max-w-[18vw] truncate sm:block lg:max-w-48">{name}</span>
            {workspace && (
              <span
                title={`Role in ${workspace.name}`}
                className="shrink-0 rounded-full bg-selection px-2.5 py-1 text-xs font-medium text-selection-ink capitalize"
              >
                {workspace.role}
              </span>
            )}
          </>
        }
      >
        <p className="mb-2 wrap-anywhere sm:hidden">{name}</p>
        <Button
          loading={busy}
          type="button"
          className="w-full rounded-md p-2 text-left hover:bg-hover"
          onClick={() =>
            void run(async () => {
              await logout();
              // Drop private route caches and drafts when leaving the account.
              window.location.replace("/");
            }, "Could not sign out. Try again.")
          }
        >
          Sign out
        </Button>
        <AppearanceSelect />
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
    <nav aria-label="Workspace" className="border-t border-divider">
      <div className="mx-auto flex max-w-6xl flex-wrap gap-x-4 px-4 sm:gap-6 sm:px-8">
        {tabs.map((tab) => (
          <DestinationLink key={tab} tab={tab} active={active} workspace={workspace} />
        ))}
      </div>
    </nav>
  );
}

const headerBar = tv({
  base: "relative mx-auto min-h-15 max-w-6xl items-center gap-1 px-4 sm:min-h-16 sm:gap-2 sm:px-8",
  variants: {
    product: {
      false: "flex",
      true: "grid grid-cols-[auto_minmax(0,1fr)_auto] sm:grid-cols-[auto_auto_minmax(0,1fr)_auto] lg:grid-cols-[auto_auto_minmax(0,1fr)_minmax(0,2.5fr)_auto]",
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
      <div className={headerBar({ product: !!productViews })}>
        <Link
          to="/"
          onClick={skipCurrentDestination}
          aria-label="Home"
          className="shrink-0"
          activeOptions={{ exact: true }}
        >
          <Brand compact={!!workspace} />
        </Link>
        {workspace && (
          <>
            <span aria-hidden="true" className="hidden pl-2 text-lg text-muted sm:inline">
              /
            </span>
            <div className="min-w-0">
              <Dropdown
                panelClassName="top-15 sm:top-16 inset-x-3 w-auto sm:left-[max(11rem,50%-25rem)] sm:w-96"
                label={`Switch workspace, ${workspace.name}`}
                trigger={
                  <>
                    <span className="truncate font-semibold">{workspace.name}</span>
                    <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted" />
                  </>
                }
              >
                {productViews && <Destinations workspace={workspace} active="products" />}
                <WorkspaceLinks
                  workspaces={session.workspaces.filter((item) => item.id !== workspace.id)}
                />
                <Link className="mt-2 block p-2 text-link hover:underline" to="/">
                  All workspaces
                </Link>
              </Dropdown>
            </div>
          </>
        )}
        {productViews}
        <Account name={session.account.name} workspace={workspace} />
      </div>
      {selection && !productViews && <Destinations {...selection} />}
    </header>
  );
}

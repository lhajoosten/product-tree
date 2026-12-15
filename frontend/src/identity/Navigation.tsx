import { Link, useLinkProps } from "@tanstack/react-router";
import { useId, useState } from "react";
import type { ReactNode } from "react";
import { Brand } from "../App";
import type { SessionSummary, WorkspaceSummary } from "../api/generated/types.gen";
import { logout } from "../api/identity";
import { useIdentityAction } from "./action";
import { ActionFeedback } from "./controls";

export function WorkspaceLinks({ workspaces }: { workspaces: WorkspaceSummary[] }) {
  return (
    <ul className="divide-y divide-[#d7e4dc] border-y border-[#d7e4dc]">
      {workspaces.map((workspace) => (
        <li key={workspace.id}>
          <Link
            to="/workspaces/$workspaceId"
            params={{ workspaceId: workspace.id }}
            className="flex items-center gap-3 py-4 text-[15px] font-semibold hover:bg-emerald-50"
          >
            <span
              aria-hidden="true"
              className="grid size-9 shrink-0 place-items-center rounded-lg bg-[#dfeeea] text-teal-900"
            >
              {Array.from(workspace.name)[0]}
            </span>
            <span className="wrap-anywhere">{workspace.name}</span>
            <span className="ml-auto text-sm font-normal capitalize text-slate-600">
              {workspace.role}
            </span>
            <span aria-hidden="true" className="pr-1 text-lg text-[#517761]">
              ›
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function Dropdown({
  label,
  trigger,
  children,
  account = false,
}: {
  label: string;
  trigger: ReactNode;
  children: ReactNode;
  account?: boolean;
}) {
  const id = useId();
  // Mount before Tab can enter. Let the browser restore focus before removing links.
  const [open, setOpen] = useState(false);
  return (
    <div className={account ? "ml-auto shrink-0" : "min-w-0"}>
      <button
        type="button"
        aria-label={label}
        popoverTarget={id}
        className="flex min-h-10 max-w-full items-center gap-2 rounded-md hover:bg-emerald-50"
      >
        {trigger}
      </button>
      <div
        id={id}
        popover="auto"
        onBeforeToggle={(event) => {
          if (event.newState === "open") setOpen(true);
        }}
        onToggle={(event) => {
          if (event.newState === "closed") setOpen(false);
        }}
        className={`absolute inset-auto top-15 sm:top-16 max-h-[70dvh] overflow-y-auto rounded-lg border border-[#d7e4dc] bg-white p-3 shadow-lg ${account ? "right-[max(1rem,50%-34rem)] w-48" : "inset-x-3 w-auto sm:left-[max(11rem,50%-25rem)] sm:w-96"}`}
      >
        {open && children}
      </div>
    </div>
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
      className="grid size-8 place-items-center rounded-full bg-[#e6efe9] text-xs"
    >
      {initials}
    </span>
  );
}

function Account({ name }: { name: string }) {
  const { busy, feedback, run } = useIdentityAction();
  return (
    <Dropdown
      account
      label={`Account, ${name}`}
      trigger={
        <>
          <Avatar name={name} /> <span className="hidden max-w-48 truncate sm:block">{name}</span>
          <span className="hidden sm:inline" aria-hidden="true">
            ⌄
          </span>
        </>
      }
    >
      <p className="mb-2 wrap-anywhere sm:hidden">{name}</p>
      <button
        type="button"
        disabled={busy}
        className="w-full rounded-md p-2 text-left hover:bg-emerald-50"
        onClick={() =>
          void run(async () => {
            await logout();
            // Drop private route caches and drafts when leaving the account.
            window.location.replace("/");
          }, "Could not sign out. Try again.")
        }
      >
        Sign out
      </button>
      {feedback && <ActionFeedback feedback={feedback} />}
    </Dropdown>
  );
}

type Destination = "products" | "members" | "settings";
type Selection = { workspace: WorkspaceSummary; active: Destination };
const labels = { products: "Products", members: "Members", settings: "Settings" };
const icons = {
  products: "M12 2 3 7v10l9 5 9-5V7zM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5",
  members:
    "M3 21v-2a6 6 0 0 1 12 0v2M13 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M16 3a4 4 0 0 1 0 8m1 2q5 1 5 8",
  settings: "M2 6h4m4 0h12M6 3h4v6H6zM2 18h12m4 0h4m-8-3h4v6h-4z",
};
function DestinationLink({ workspace, active, tab }: Selection & { tab: Destination }) {
  const props = useLinkProps({
    to: "/workspaces/$workspaceId",
    params: { workspaceId: workspace.id },
    search: tab === "products" ? {} : { tab },
  });
  // Mark only the authorized view on screen, even during pending navigation or a role change.
  return (
    <a
      {...props}
      aria-current={active === tab ? "page" : undefined}
      className="flex min-h-[46px] items-center gap-1 border-b-2 border-transparent hover:text-teal-800 aria-[current=page]:border-[#075e48] aria-[current=page]:font-semibold aria-[current=page]:text-[#075e48] sm:gap-2"
    >
      <svg
        className="hidden size-4 min-[360px]:block"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d={icons[tab]} />
      </svg>
      {labels[tab]}
    </a>
  );
}

function Destinations({ workspace, active }: Selection) {
  const tabs: Destination[] = ["products"];
  if (workspace.role === "owner") tabs.push("members");
  if (workspace.role !== "viewer") tabs.push("settings");
  return (
    <nav aria-label="Workspace" className="border-t border-[#d7e4dc]">
      <div className="mx-auto flex max-w-6xl gap-4 px-4 sm:gap-6 sm:px-8">
        {tabs.map((tab) => (
          <DestinationLink key={tab} tab={tab} active={active} workspace={workspace} />
        ))}
      </div>
    </nav>
  );
}

export function Navigation({
  session,
  selection,
}: {
  session: SessionSummary;
  selection?: Selection;
}) {
  const workspace = selection?.workspace;
  return (
    <header className="border-b border-[#d7e4dc] bg-white text-sm font-medium">
      <div className="relative mx-auto flex min-h-15 max-w-6xl items-center gap-2 px-4 sm:min-h-16 sm:gap-4 sm:px-8">
        <Link to="/" aria-label="Home" className="shrink-0" activeOptions={{ exact: true }}>
          <Brand compact={!!workspace} />
        </Link>
        {workspace && (
          <>
            <span aria-hidden="true" className="hidden text-lg text-slate-400 sm:inline">
              /
            </span>
            <Dropdown
              label={`Switch workspace, ${workspace.name}`}
              trigger={
                <>
                  <span className="truncate font-semibold">{workspace.name}</span>
                  <span aria-hidden="true">⌄</span>
                </>
              }
            >
              <WorkspaceLinks
                workspaces={session.workspaces.filter((item) => item.id !== workspace.id)}
              />
              <Link className="mt-2 block p-2 text-teal-900 hover:underline" to="/">
                All workspaces
              </Link>
            </Dropdown>
            <span className="shrink-0 rounded border border-[#d7e4dc] px-2 py-1 text-xs capitalize">
              {workspace.role}
            </span>
          </>
        )}
        <Account name={session.account.name} />
      </div>
      {selection && <Destinations {...selection} />}
    </header>
  );
}

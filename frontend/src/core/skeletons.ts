import type layouts from "@/layouts.bones.json";

export type Layout = keyof typeof layouts;
type View = {
  name: Layout;
  ready: string;
  // Only list modules whose layout impact is confined to the indicated views.
  sources?: string[];
  panel?: { name: Layout; open?: string; beforeOpen?: string };
};
type Variant = View & {
  example: string;
  matches: (search: URLSearchParams, hash: string) => boolean;
};
export type SkeletonRoute = {
  fullWidth?: boolean;
  message: string;
  defaultView: View;
  variants: Variant[];
};

// Every generated page needs a capture or an explicit synchronous exemption.
const registry = {
  "/enroll": null,
  "/recover": null,
  "/reset-password": null,
  "/security": {
    message: "Loading security…",
    defaultView: {
      name: "security",
      ready: '[data-view="security"]',
      sources: [
        "features/accounts/components/Security.tsx",
        "features/accounts/components/RecoveryCodes.tsx",
        "features/accounts/components/Sessions.tsx",
      ],
    },
    variants: [],
  },
  "/profile": {
    message: "Loading profile…",
    defaultView: {
      name: "profile",
      ready: '[data-view="profile"]',
      sources: ["features/accounts/components/Profile.tsx"],
    },
    variants: [],
  },
  "/": {
    message: "Loading account…",
    defaultView: {
      name: "account",
      ready: '[data-view="picker"]',
      sources: ["features/identity/components/WorkspaceList.tsx"],
    },
    variants: [
      {
        name: "join",
        example: "?join=true",
        matches: (search) => search.get("join") === "true",
        ready: "main form input",
        sources: [
          "features/identity/components/JoinWorkspace.tsx",
          "features/identity/components/WorkspaceList.tsx",
        ],
      },
    ],
  },
  "/workspaces/$workspaceId": {
    message: "Loading workspace…",
    defaultView: {
      name: "products",
      ready: '[data-view="products"]',
      sources: [
        "features/products/components/ProductHome.tsx",
        "features/products/components/ProductRoles.tsx",
      ],
      panel: {
        name: "roles",
        beforeOpen: "[data-view=products] li:first-child button[aria-label^='Actions for ']",
        open: "[popover] button:has-text('Manage access')",
      },
    },
    variants: [
      {
        name: "settings",
        example: "?tab=settings",
        matches: (search) => search.get("tab") === "settings",
        ready: '[data-view="workspace"] input[name=name]',
        sources: ["features/identity/components/Workspace.tsx"],
      },
      {
        name: "members",
        example: "?tab=members",
        matches: (search) => search.get("tab") === "members" || search.get("admin") === "true",
        ready: 'section[aria-label="Workspace membership"]',
        sources: [
          "features/identity/components/Workspace.tsx",
          "features/identity/components/Roster.tsx",
        ],
      },
    ],
  },
  "/workspaces/$workspaceId/products/$productId": {
    fullWidth: true,
    message: "Loading product…",
    defaultView: {
      name: "tree",
      ready: "[data-overview]",
    },
    variants: [
      {
        name: "inbox",
        example: "?view=inbox#product",
        matches: (search) => search.get("view") === "inbox",
        ready: "[data-inbox]",
        sources: ["features/products/components/Inbox.tsx"],
      },
      {
        name: "productSettings",
        example: "?view=settings#product",
        matches: (search) => search.get("view") === "settings",
        ready: "[data-product-settings]",
        panel: { name: "policy", open: "button[data-policy-trigger]" },
      },
      {
        name: "releases",
        example: "?view=releases#product",
        matches: (search) => search.get("view") === "releases",
        ready: "[data-release-view]",
        sources: [
          "features/products/components/Releases.tsx",
          "features/products/components/PbiList.tsx",
        ],
      },
      {
        name: "backlog",
        example: "?view=backlog#product",
        matches: (search) => search.get("view") === "backlog",
        ready: '[aria-label="Prioritized PBIs"]',
        sources: [
          "features/products/components/Backlog.tsx",
          "features/products/components/BacklogAssignments.tsx",
          "features/products/components/WorkStatus.tsx",
          "features/products/components/PbiList.tsx",
        ],
      },
      {
        name: "sprint",
        example: "?view=sprint#product",
        matches: (search) => search.get("view") === "sprint",
        ready: '[aria-label="Sprint work"]',
        sources: [
          "features/products/components/Sprint.tsx",
          "features/products/components/SprintBoard.tsx",
          "features/products/components/WorkStatus.tsx",
          "features/products/components/PbiList.tsx",
        ],
      },
      {
        name: "detail",
        example: "#product/pbi/$pbiId",
        matches: (_, hash) => /\/(pbi|task)\//.test(hash),
        ready: '[data-layout="draft"]',
        sources: [
          "features/products/components/DraftPanel.tsx",
          "features/products/components/DraftForms.tsx",
          "features/products/components/ReleasePlanner.tsx",
        ],
        panel: { name: "draft" },
      },
    ],
  },
} satisfies Record<string, SkeletonRoute | null>;

export const skeletons: Record<keyof typeof registry, SkeletonRoute | null> = registry;

export function isRegisteredPath(path: unknown): path is keyof typeof skeletons {
  return typeof path === "string" && Object.hasOwn(skeletons, path);
}

export function findSkeleton(fullPath: unknown, search: string, hash: string) {
  if (!isRegisteredPath(fullPath)) return undefined;
  const route = skeletons[fullPath];
  if (!route) return undefined;
  const params = new URLSearchParams(search);
  const view = route.variants.find((variant) => variant.matches(params, hash)) ?? route.defaultView;
  return { name: view.name, message: route.message };
}

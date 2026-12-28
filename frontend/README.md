# Product Tree frontend

## Docker development

From the repository root, run `task app-up` to build and start the frontend and
backend in the background. The frontend generates the SDK after the backend
starts serving its OpenAPI contract. Open http://localhost:5173 for the app.
Request http://localhost:5173/api/ready to check readiness through the `/api` proxy.

The image includes Playwright Chromium. Vite watches the mounted source files
and regenerates skeletons automatically. The SDK, route tree and skeleton JSON
are written into the checkout as the owner of `frontend/src`. Dependencies and
browser binaries stay in the image. Use one dev server per checkout.

Use `task app-logs` to follow logs and `task app-stop` to stop the frontend and
backend containers. Re-run `task app-up` after dependency, Vite configuration
or image changes. Component and stylesheet edits take effect on save.

## Routes

TanStack Router generates `src/routeTree.gen.ts` from `src/routes/`. The Vite
plugin maintains it during development, and `pnpm typecheck` and `pnpm build`
generate it before checking types. Run `pnpm generate:routes` to regenerate it
on its own. The generated tree is ignored by Git.

Automatic code splitting is enabled in the Vite router plugin. Keep route options
and components together in each route file: the plugin lazy-loads route components
and error boundaries while keeping search validation and loaders eager, so data
and UI can load in parallel. Do not add manual `.lazy.tsx` companions or
`React.lazy` wrappers for route components. Shared UI may be emitted into shared
chunks; the root application shell stays eager.

Use folders for multi-segment routes and `route.tsx` for their route definitions,
for example `routes/workspaces/$workspaceId/route.tsx`. The product route lives at
`routes/workspaces/$workspaceId_/products/$productId/route.tsx`: the trailing `_`
keeps it outside the workspace route's loader and layout without changing its URL.

The root route renders the shared application shell. Use `PageHeading` for the
main heading of each page so the shell can focus it after client-side navigation.
`PageState` provides headings and feedback for loading, empty, and failed pages.

## Loading states and notifications

The router shows a Boneyard skeleton after 200 ms on Home, 250 ms on workspace
pages and 350 ms on product views to allow for their sequential access checks.
Once shown, a route skeleton stays visible for at least 180 ms. Content fades
in over 120 ms unless reduced motion is enabled. Drafts, product policies and
product roles announce loading immediately and show an inline skeleton only
after 150 ms. Pages without a loader, such as account enrollment and recovery,
render immediately. Navigation and actions share a progress bar.

### Automatic skeleton capture

Start Compose with `task app-up` or run `pnpm dev` from `frontend` with Node 26
and the generated API client. For local development outside Docker, install
the browser once with `pnpm exec playwright install --only-shell chromium`.
Vite captures the registered views on startup and after a 500 ms pause in edits.
Shared and unfamiliar files trigger a full capture. Changes to known view-specific
modules only recapture those views. Captures include the 740px explorer
breakpoint and the full-width header through 1920px. Product views capture the header,
explorer, navigation and body separately up to 1920px. Each region uses
the viewport breakpoint with the same width constraints as its loaded view.
The browser uses local fixtures and blocks unmatched API calls. It needs no
backend or signed-in session. Check the Vite log for capture errors.

Review and commit changes to `src/layouts.bones.json` alongside the component.
`pnpm generate:bones` forces a full refresh. `pnpm check:bones` performs the
same capture without writing and fails on drift. Both commands start their own
Vite server on 127.0.0.1:4181. CI runs the read-only check after installing
Chromium.

To verify live capture in Compose, wait for the first `[boneyard] Capturing`
log entry. Temporarily lengthen the heading in `src/features/identity/components/WorkspaceList.tsx`
until it wraps. Look for `Capturing account, join` and check the JSON diff
on the host. Restore the heading and verify the original JSON returns.

### Adding a page or panel

1. Register the generated route's full path in `src/core/skeletons.ts`. Use `null`
   only for synchronous pages. `pnpm check` compares the registry with the
   generated routes and rejects exemptions for loaders and before-load hooks.
2. Provide a default view with a unique name and a selector that becomes visible
   once the data has loaded. Add variants with a matching rule and an example
   URL suffix. A nested panel can supply its own name and optional opener.
   Only list `sources` for files whose effects are confined to the specified views.
3. Extend the fixtures and parameter substitutions in `e2e/layouts.ts` as needed.
   The capture script and delayed-load browser tests use the same examples. Verify the generated output and run `pnpm check`.

### Action feedback

Keep existing content mounted during local saves. Routine success messages
share one 2.5-second confirmation so consecutive saves leave the next action
reachable. Keep errors and refresh retries separate from this confirmation.
Use `Button` with `loading` for the initiating control. When controls share an
action, give each request a `target` and compare it with `action.pending`.

For `useAppMutation` and `useRouteMutation`, configure either or both messages in the domain hook.

```ts
meta: {
  toast: {
    success: "Backlog priority updated.",
    error: "Could not update the backlog. Review the saved order.",
  },
},
```

Each message can also be a formatter returning a string or `undefined` to
stay silent. Success receives `(result, variables)` after the write and refresh.
Error receives `(error, variables)` after any optimistic rollback. Narrow the
`unknown` error before using it. The original rejection still reaches the caller.
Skipped calls and handled `false` results stay silent. Omit the error message
when inline feedback already explains the failure.

Leave the enclosing
`useIdentityAction().run` success option unset to avoid duplicate notices.
For actions outside Query, pass the message to `useIdentityAction().run`.
The shared Sonner host survives navigation. Reads omit the message. Return
`false` for handled conflicts or unconfirmed writes. Keep actionable errors,
verification prompts and sensitive invitation results inline.

## Feature layout

Put each feature under `src/features/<feature>/`. Shared UI belongs in
`src/core/components/`, app infrastructure in `src/core/` and query wrappers
in `src/core/query/`. Keep file-based routes in `src/routes/` and API transport
and generated clients in `src/api/`.

- Put React views in `components/` as `.tsx` files. Style them with Tailwind
  utilities, variants and slots. Only the global `src/index.css` stylesheet is allowed.
- Put each custom hook in `hooks/use-<feature>-<optional-scope>.ts`, using
  kebab case for the filename and camel case for the export. For example,
  `use-product-roles.ts` exports `useProductRoles`.
- Keep query definitions, pure helpers, shared feature types and their tests
  in `lib/` as `.ts` files. Co-locate tests with the modules they cover.

Both `pnpm lint` and `pnpm lint:fix` run Oxlint. The `design/feature-paths`
rule checks source paths. Since Oxlint skips non-script files, the rule also
checks their paths once while linting `src/main.tsx`. Diagnostics there name
the offending asset or stylesheet. Run full lint after adding these files.
The `design/feature-hooks` rule checks hook declarations and named exports
and reports the expected filename. Neither rule moves or renames files.

Keep app compositions such as routed pages and feedback in `core/components`.
Features own domain decisions, server actions and screen layouts.

The source checker enforces these import boundaries, including re-exports.

| Dependency                        | Owner        |
| --------------------------------- | ------------ |
| Lucide React and inline SVG icons | `core/icons` |
| React Aria Components             | `core/ui`    |
| TanStack Form                     | `core/form`  |
| TanStack Table                    | `core/table` |

Oxlint checks imports and re-exports with `no-restricted-imports`. Its
`design/icons` rule keeps inline SVG in the icon module. The
`design/variants` rule checks class values at JSX and object property
use sites. Use a static literal, call a recipe or slot, or forward a
`className` prop. Replace `className={colors[status]}` with a variant
such as `className={badge({ status })}`. Choose variants inside the call.

The rules do not guess which data strings are Tailwind classes. They cannot
detect unused maps or follow values through arbitrary helpers. Use semantic
roles or stable data attributes in browser tests.

Use `core/icons` for Lucide and custom interface icons. Keep mappings from stored
identifiers in their feature. Put decorative SVG illustrations in the feature's
`assets/` directory and use empty alternative text.

## UI primitives

Use `core/ui` for domain-independent controls. Keep routing, session and query
logic in callers. React Aria Components provides keyboard and press handling
for `IconButton` and field semantics for `TextField`. Pass a visible `label`,
controlled `value`, `onChange` and optional `description` and `error` strings.
Use `multiline` for notes. Icon buttons require an accessible `label` and
`onPress`. Use `Checkbox` with `checked` and a boolean change handler.

```tsx
import { useState } from "react";
import { X } from "@/core/icons";
import { IconButton } from "@/core/ui/IconButton";
import { TextField } from "@/core/ui/TextField";

function Details({ onDismiss }: { onDismiss: () => void }) {
  const [name, setName] = useState("");
  return (
    <>
      <TextField label="Sprint name" value={name} onChange={setName} required />
      <IconButton label="Close details" onPress={onDismiss}>
        <X aria-hidden="true" />
      </IconButton>
    </>
  );
}
```

`Button` keeps native submit behaviour. Pass `loading` for a pending action
and use `aria-disabled` for controls that must keep focus during the request.
`Select` retains native keyboard and mobile choice handling with typed options.
`Dropdown` is a native popover disclosure for mixed links and actions, with
Tab navigation, Escape dismissal and native focus return.

## Component styling

Keep static utilities inline. Use native Tailwind modifiers such as
`hover:`, `focus-visible:` and `disabled:` for browser states. Use
`tv()` from `tailwind-variants` when props or application state select classes.
Define the shared styling in `base` for one element, or in a `root` slot with
named parts for a composite control. Keep the recipe with the component.
Avoid standalone style strings, conditional class expressions and concatenation.

```tsx
const badge = tv({
  base: "rounded border border-divider bg-surface text-foreground",
  variants: { selected: { true: "bg-action text-white" } },
});

const action = tv({
  slots: { root: "relative focus-visible:outline-focus", label: "inline-flex" },
  variants: { loading: { true: { label: "opacity-0" } } },
});
```

Derive props with `VariantProps<typeof action>` and call the slots returned by
`action({ loading })`. See Button for the full example. Add shared semantic
tokens for recurring design roles in the Tailwind theme in `src/index.css`.
Keep one-off layout measurements local.

### Surface and typography roles

Use the theme roles in `src/index.css` for repeated surfaces. The page uses
`bg-surface text-foreground`, the header uses `bg-header` and floating panels
use `bg-raised`. Use `border-divider`, `outline-focus` and the selection roles
for structure and interaction. Keep stage markers paired with a visible label.
The explorer has its own background, text, hover and selection roles.

Use `page-title` for responsive page headings, `section-title` for sections,
`metadata` for supporting text and `identifier` for compact codes. Shared form
controls use `px-control-x py-control-y`. Keep layout-specific sizing local.

### My profile

Open **My profile** from the account menu, even if you have no workspace memberships.
Your display name is shared across workspaces. Save changes or cancel to return to
the previous view. Opening `/profile` directly returns you to the workspace picker
when you finish. Unsaved edits are discarded when your session ends or you switch
accounts.

### Security

Open **Security** in the account menu or visit `/security`. You can manage
passkeys without a workspace membership. Choose **Add passkey**, enter a
recognizable private name and choose **Create passkey**. Save the backup on
a different device or in a different password manager. Cancel the prompt
to leave the account unchanged.

You can rename a passkey, see known creation and last-use dates, or confirm
revocation if another passkey remains. When prompted, verify with an existing
passkey and submit the change again. Revocation prevents future sign-ins with
that passkey. It leaves existing browser sessions active and does not remove
the saved credential from your device.

Use **Use email and password** on the sign-in page or when asked to
verify a sensitive change. Enter your verified address and password, then a
fresh code from the app. After verification, review the change and submit it
again. A password alone cannot open a workspace.

If you forget your password, choose **Forgot password?** under **Use email
and password**. Open the link in your email, enter a new password and a fresh
authenticator code, then sign in again. If you also lost your authenticator,
use another passkey or choose **Lost your authenticator?**.

When **Password and authenticator** is available, verify your address in
**My profile** first. Enter a new password, scan the QR code in an
authenticator app or enter the setup key manually, then enter its six-digit
code. Keep the existing authenticator until a replacement is confirmed.
Canceling leaves the current sign-in method in place. If setup is temporarily
unavailable, an existing password and authenticator stay visible. You can
still remove the pair after verifying your identity if you have a passkey.

Choose **Generate recovery codes** and copy or download the set. Save it
separately from your authenticator and confirm that you saved it. Only the
remaining count is available after you leave. If interrupted, refresh Security
and replace the set. Confirmation invalidates all older codes. Using a code
for recovery also requires access to your verified mailbox.

Under **Active sessions**, **This session** marks your current browser.
Other sessions show when they were last active. Device names are approximate,
and older sessions may just say **Browser**. Choose **Sign out** beside one
session or **Sign out other devices** to end all other sessions. Confirm the
action and, if prompted, verify with a passkey and confirm again. Your current
session stays signed in. To leave this browser, use **Sign out** in the account
menu. Refreshing the page drops expired sessions from the list.

### Appearance

Choose System, Light or Dark in the account menu. Sign-in, enrollment and
recovery show only the brand in the header and respect the saved choice.
System follows operating system changes. The preference is local to this
browser. When storage is unavailable it lasts until reload. The early script
in `index.html` sets the initial palette before app startup. The appearance
provider then synchronizes the root dark class, skeletons and notifications.
The logo and account illustration inherit the page colour scheme. On wide
screens, move the pointer over the tree or activate it to trace the hierarchy.
Reduced motion replaces the moving highlight with a stationary one.

## Typed forms

Import `useAppForm` from `core/form/use-app-form` and `FormTextField` or
`FormCheckbox` from `core/form/fields`. Pass the inferred field directly to
check its value type. Use a matching Zod contract and parse explicitly when
the payload requires transformations.

```tsx
const schema = z.object({ name: z.string().trim().min(1, "Enter a name") });

function NameForm({ save }: { save: (input: z.output<typeof schema>) => Promise<void> }) {
  const form = useAppForm({
    defaultValues: { name: "" },
    validators: { onSubmit: schema },
    onSubmit: ({ value }) => save(schema.parse(value)),
  });

  return (
    <form.AppForm>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void form.handleSubmit();
        }}
      >
        <form.Field name="name">
          {(field) => <FormTextField field={field} label="Name" />}
        </form.Field>
        <form.SubmitButton>Save</form.SubmitButton>
      </form>
    </form.AppForm>
  );
}
```

Await the feature action in `onSubmit`. Handle rejected writes in the action,
preserve edits and pass server field errors to the field's `error` prop.
Reset only after confirmed success or explicit cancellation. Query mutations
own cache updates and toast metadata. Offer a read retry if refresh fails
after a successful save. Keep recovery drafts scoped to the current account.

Product and identity forms use the shared hook for editable values and submission.
Keep one-time codes in the grant-code flow so they stay out of form developer tools.
Recovery drafts mirror only fields that must survive an interrupted session.
Keep revision tokens, policy previews and reconciliation outcomes with their
feature actions. Immediate commands such as product appearance changes,
backlog moves and passkey verification use the existing action hooks directly.

## Tree views

Use `TreeView` from `core/ui/TreeView` inside a labelled navigation region.
The connector describes how each node appears. Give each occurrence a stable
key, including its parent path when the same record appears in two branches.
The optional `drag` bindings on a connected item apply to its label button.
Provide the same operations through the action menu for touch and keyboard.

```tsx
type Folder = { path: string; name: string; files?: Folder[] };
const connectFolder: TreeViewItemConnector<Folder> = (folder) => ({
  key: folder.path,
  label: folder.name,
  children: folder.files ?? [],
});
```

Pass `items`, `connectItem={connectFolder}`, `activeKey`, `expandedKeys`,
`onToggle` and `onSelect`. The caller controls both states. The nested lists
use native disclosure and selection buttons. An optional decorative icon
and emphasis can distinguish groups. Keep business rules, routing and
mobile presentation in the caller, as in the product Explorer.

## Data tables

Define columns with `columnsFor<Row>()` and its typed `accessor` and `display`
helpers. Keep column definitions stable across renders. Pass the resulting
`columns`, query `data` and a stable `getRowId` to `useAppTable`. Render
`<DataTable label="Members" table={table} />` from `core/table`.

```tsx
import { columnsFor, useAppTable } from "@/core/table/use-app-table";
import { DataTable } from "@/core/table/DataTable";

type Member = { id: string; name: string };
const member = columnsFor<Member>();
const columns = member.columns([member.accessor("name", { header: "Member" })]);

function Directory({ members }: { members: Member[] }) {
  const table = useAppTable({
    data: members,
    columns,
    getRowId: (row) => row.id,
    sorting: true,
  });
  return <DataTable label="Members" table={table} />;
}
```

The default preserves server order and shows all supplied rows. Enable
`sorting`, `filtering` or a positive `pageSize` only for complete local data.
Set `selection` to opt in and supply a labelled checkbox display column
bound to the row selection API. Keep server sorting and pagination in the
query key for remote collections. Never sort a manually ordered backlog
before computing move targets.

The workspace roster and product role directory compare members across
columns and support sorting by name. Personal responsibilities stay a list.
Backlog moves use adjacent IDs in canonical priority order, so the backlog
remains an ordered list. Sprint membership uses that same order and the
board groups tasks under each item. Keep both as lists with their existing
keyboard and pointer actions, which also fit narrow screens.

## Server data

### Reads and private cache lifetime

Each router owns a QueryClient. Use `accountKey(accountId)` for private data
and extend `productKey(accountId, workspaceId, productId)` for product resources.
After a route commits an identity, `IdentityRecovery` removes other accounts'
entries. A signed-out view drops all account entries. Sign-out also performs a
full navigation. Keep tokens, credentials and unsaved form input out of the cache.

Use `defineQuery(key, read, staleTime)` with a validated API read that accepts
an abort signal. `useAppQuery(options, enabled)` shares reads and supports lazy
panels. The default freshness interval is zero milliseconds. A disabled observer
can still see cached data, so verify access before mounting private views.

For protected routes use `routeQuery`. The loader checks session, workspace
and product on every entry before reusing a product list or tree for up to
15 seconds. Older successful snapshots render after those checks while a
background read updates the view. A transient failure leaves the snapshot
visible with a warning. Access failures replace the protected view. Missing,
failed and explicitly invalidated entries require a blocking read.
Product creation and tree writes invalidate their snapshots. Selecting the
current destination again does not navigate.
`useRouteQuery` subscribes without refetching on mount, focus or reconnect.
The typed key is available as `options.queryKey`. Workspace detail and roster
reads always recheck access on navigation. Open product role panels reuse a
workspace roster for up to 15 seconds and request grants separately. Membership
changes invalidate those projections for that workspace. Personal roles and
owner directories use separate keys.

### Session and credential boundaries

- Home, workspace routes and invitation actions call `freshSession`. Each check
  uses its own request and drops its query on completion so a prior focus check
  cannot authorize a later action. The router owns the committed session.
- The invitation dialog checks access on return to a visible tab and before
  issuance, reveal, selection and copy. Acceptance checks the displayed account.
  There is no polling or automatic retry.
- `/enroll` resumes a restricted setup with an HttpOnly cookie. The browser
  submits an invitation or setup code only on explicit action. Reloading after
  email confirmation returns to method selection, where starting a new
  authenticator replaces the previous unconfirmed setup. Recovery codes appear
  once before a separate sign-in. If the receipt is lost, sign in and replace
  the codes in Security.
- Sign-in, passkey verification, enrollment and recovery call WebAuthn and the
  identity API directly to preserve user gestures and keep credentials out of
  query and mutation state. Invitation issuance and acceptance also stay direct
  because their responses or inputs contain secrets. Logout replaces the page
  after the server confirms the session ended.
- Sign-in, verification, permission changes and session expiry reload the
  active route to rebuild navigation and access together. The route error
  boundary retries reads. Tree writes refresh that route for server-derived
  hierarchy and counts. Draft edits use the returned revision directly and
  only task changes refresh the tree. Product creation with a lost response
  checks the list before allowing another attempt.

### Writes and recovery

Use `useRouteMutation` for one route snapshot or `useAppMutation` for domain
writes with shared keys, custom refreshes or multiple entries. See
`src/features/products/hooks/use-tree-write.ts` for the shared tree mutation key. Appearance,
backlog priority and sprint membership preview changes immediately. Creation,
access changes and revision-sensitive saves wait for confirmation.

This counter uses the authoritative value returned by the server to skip a second read.

```ts
const count = defineQuery([...accountKey(accountId), "count"], readCount);
const increment = useAppMutation({
  mutationKey: [...accountKey(accountId), "increment"],
  mutationFn: (delta: number) => saveIncrement(delta),
  optimistic: (delta) => [writeQuery(count.queryKey, (old) => old + delta)],
  onSuccess: (saved, _, __, { client }) => client.setQueryData(count.queryKey, saved),
  meta: { toast: { success: "Count saved." } },
});
```

- `run(variables)` returns the write result or the exported `skipped` symbol
  when that mutation key is busy or another write owns a matching entry.
  Check for `skipped` before navigating or dismissing a form.
- `onMutate` runs after cancellation and before edits. Its return value goes
  to the lifecycle callbacks. Use immutable updaters. `writeQuery` updates an
  existing tagged entry. `writeQueries(filters, accepts, update)` also requires
  a type guard for the family. Empty entries stay empty. Overlapping edits
  run in order and share a snapshot. Failure restores only the same entry
  and version. Returning `false` withdraws an unconfirmed edit without a toast.
- Use `invalidate` for exact or prefix filters, independent of optimistic edits.
  Overlapping filters refresh active matches once. Use `refresh` for additional
  read-only work and reject it on failure. Avoid listing the same read in both.
  Keep refreshes out of `onSettled` because lifecycle callbacks run once.
  By default a failed write also reconciles. Use `refreshOnError(error)` to
  skip redundant reads when authentication recovery owns access errors.
- A rejected write retains its original error even if the subsequent read fails.
  For an uncertain response, verify current state before offering resubmission.
  A confirmed write with a failed refresh keeps its result, marks affected
  queries stale and shows a warning. **Retry** repeats only the reads.

## Sign-in and workspace access

If a workspace check fails, **Try again** rechecks the same link. **Back to
workspaces** returns to the workspace picker. A denied link shows no workspace
or product details.

Sign in at http://localhost:5173 to choose a workspace, or open a workspace
link to sign in and continue there. If a session ends during a save, signing
in with the same account restores pending edits in the current page. Review
and submit them again to save, or choose **Discard draft and leave** to
return home. Drafts are held in memory and do not survive a reload.

On a fresh installation, open Home and choose **Start setup**. Enter the
one-time installation secret when prompted. Verify your email if mail is
configured, name the workspace and secure your account. Without mail, use a
passkey. Save the recovery codes and sign in separately. Resume at Home in
the same browser within one hour. If access is lost, follow the
[operator instructions](../backend/README.md#first-account).

With an emailed invitation, open the private link and choose **Review
invitation** within one hour. Check the workspace and role. If you have an
account, sign in with the invited address and accept. To switch, select the
matching login in your passkey or password manager. Existing members can
open the workspace and keep their current role. New users enter their name,
secure their account and save recovery codes before signing in.

With a manual code and an existing account, follow **Use an invitation or setup code** →
**Sign in to join**, or choose **Join with a code** in the workspace picker.
Confirm the displayed account before accepting. A successful invitation
returns you to the workspace list so you can choose which workspace to open.

For a new account with a manual code, paste the full 43-character invitation
or operator setup code and enter your display name. Complete the requested
verification and setup steps, then sign in.

On `/recover`, try another method or device first. With a verified mailbox
and a saved recovery code, request a link and open it within 15 minutes.
Entering a code uses it immediately. Only completing the new passkey
removes previous sign-in methods, ends sessions and replaces the backup
codes. Save the new set and sign in again. Without email access or a code,
choose **Use an operator token** after independent identity verification.

The browser must support WebAuthn JSON options. First-account setup and operator recovery
are documented in the [backend guide](../backend/README.md#passkeys-and-workspace-access).
The app keeps the session cookie on the same origin as the browser and sends
identity requests through the existing `/api` proxy.

## Workspace navigation

Choose a workspace by name and role or use **Join with a code** or
**New workspace**. The account menu includes **Sign out**. The Product Tree
mark returns to Home. Open the account menu and select another workspace to switch directly
to its Products. Escape closes the menu and restores focus.
The pill beside the account name shows your role in the active workspace.
The active workspace appears below your name.

**Members** is available to Owners. **Settings** lets Owners and Editors
rename the workspace. The current role determines the available destinations
on each visit. Older `?admin=true` links open Members for Owners, Settings
for Editors and Products for Viewers.

### Invite a member

Choose **Members → Invite member**. Enter the recipient’s email, review the
role (Viewer by default) and select **Send invitation**. If prompted, verify
your identity and review the invitation before submitting again.

**Pending invitations** shows the recipient, role, delivery status and expiry.
Use **Refresh** to check delivery. **Resend** replaces the old link and any
unfinished setup with a new one-hour invitation. **Revoke** cancels both.
Any Owner can manage outstanding email invitations.

On installations without mail, choose **Issue invitation** instead.

**Invitation ready** shows the workspace and role used to create the code.
Choose **Copy code** and share it privately. If the browser blocks clipboard
access, use **Select code** and copy the selection manually. The code works
once and expires after 24 hours.

**Done**, Escape and navigation clear the displayed code without revoking
the invitation. The app checks access when you return to the tab and before
revealing or copying a code.

### Manage members

In **Members**, choose **Manage** beside a person. The list marks your account
with **You** and shows account IDs when names match. Select a proposed role
and choose **Save role**, or choose **Remove member** and review the separate
confirmation. Cancel or press Escape to leave without saving.

Assign a second Owner before demoting or removing the only Owner. Demoting
or removing an Owner invalidates their outstanding workspace invitations.
If prompted, verify your passkey, review the choice again and submit it
explicitly. A role change during review requires a fresh decision.

## Products

Selecting a workspace opens its Products page. Owners and Editors can choose
**Create product** in an empty workspace or **New product** above the list.
Names are trimmed, limited to 120 characters and unique within the workspace
regardless of case. Viewers can open products and read their trees.

A product opens at `/workspaces/$workspaceId/products/$productId`. Bookmark
that URL to reopen the tree or choose **All products** to return to the list.
Access is checked again on each visit.

If a save response is lost, the form checks the product list before offering
another submission. A matching name links to the existing product. If the
check fails, **Refresh list** repeats only the read. After session expiry,
a restored draft still requires an explicit save.

## Product policy

Open **Product settings** in the Explorer footer (`?view=settings`) for
appearance, product access and **Product policy**. Returning from the directory
resumes the last work view. Selecting a branch leaves settings. Members can
inspect the rules. Owners can change them after recent passkey verification.
**New work only** leaves started PBIs and their tasks on their existing rules.
To change unfinished work too, enter a reason, preview the affected PBIs and
confirm. Only changed settings apply to those PBIs. Completed work is excluded.

## Explorer

### Component contract

`ExplorerProps` in `features/products/components/Explorer.tsx` describes
a controlled product explorer. Pass a read-only `ExplorerNode` hierarchy
with a stable key per occurrence and an item ID shared across occurrences. A feature shared by two releases has
different keys in each path. The component treats keys as opaque.
`useTreeSelection` owns bookmark translation and selection.

| Input          | Interaction                             | Effect                                                                  |
| -------------- | --------------------------------------- | ----------------------------------------------------------------------- |
| `grouping`     | `onGroupChange("product" \| "release")` | Browse a different hierarchy while keeping the current scope.           |
| `expandedKeys` | `onToggle(key)` or `onCollapse()`       | Expand or fold rows independently of selection.                         |
| `activeKey`    | `onSelect(key)`                         | Select a path. Pass `null` when unavailable so no row appears selected. |

Supply PBI counts per occurrence and release shortcuts with opaque keys.
Pass `renderProductChoices` to populate the card switcher on demand.
Call its close callback when choosing a product on mobile. Use `renderFooter`
for Product settings and recovery. Close the mobile pane on navigation.
**All work** clears the branch selection. Product grouping lists releases
under the tree. Release grouping shows expandable release branches instead.
Pass `onCreate` for editors and owners to offer creation beside a parent.
The caller supplies the product icon, background and subtitle. The component
owns the mobile disclosure and Escape focus restoration. Its nested lists
use separate native buttons for expanding and selecting with Enter or Space.

### Using the explorer

Opening a product from the directory or product switcher starts in Overview.
This browser remembers the last valid view, scope and sprint mode for each
account and product when local storage is available. The saved identifiers
are only used to build those links. Bookmarks, refresh, Back and Forward
use the URL directly. A bare product URL opens Overview, including
the link used to set up a newly created product.

Backlog, Overview, Releases and Sprints use the full working pane. Full work items retain a reading width limit. The breadcrumb shows the path inside a product. At the root, the product switcher already identifies the product on larger screens.

The header keeps the brand on the left, navigation centered and the account with the active workspace on the right. Open the account menu to switch workspaces, manage your profile, choose an appearance or sign out. Below 1024px the navigation moves to a second row.

Use the four centered destinations for Overview, Backlog, Releases and
Sprints. Overview returns to the product root, including from item details.
Back restores the previous location. The separate Create control is available
to editors and owners. Select the product name in the Explorer card to switch
products. The adjacent chevron folds the tree. On phones, open Explorer first.
Open the account menu for Products and available administration.
The explorer starts **By product**. Changing the grouping only changes
what you browse. Select an item to filter the current view. In Backlog and
Sprints, clear the branch or release separately, or choose **Show whole
product**. Widening keeps your sprint and board or planning mode.
Below 740 px, the caller supplies `mobileContext` with the current branch and
**All products** alongside **Explorer**. The folded toolbar also provides the
navigation loading skeleton. Open **Explorer** to browse. Escape closes it and returns
focus to the button. Selecting an item closes it and opens the selection.

Owners and Editors can choose a **Card background** when creating a product.
Choose Mountains (the default), Coast, Dunes or Blank for a plain card.
Use **Product settings** in Explorer to change the icon or background for everyone.
Changes save immediately. Changing the background leaves the icon unchanged.

Use **New epic** and **New release** at the top of Overview. The header
**Create** menu offers shortcuts across views. In the PBI drawer, **Add task**
sits beside the count. Use each task’s menu to open it or manage eligible work.

Owners and Editors can add, edit or clear optional product purpose and objective,
epic problem, outcome and measure, and feature capability, scope, exclusions,
rules and example. Creation still needs only a name. Use Set an objective or the single
edit button on Overview to save objective and purpose together. Save checks
both original values. Epic and feature edits check one field at a time. A conflict keeps your draft open so you can copy it before
cancelling to review the saved value. Viewers can read these fields.

Overview shows the objective, work awaiting a decision and contributing epic
outcomes. Open an attention row to inspect a PBI. Follow a named sprint or
release to its scope. Plans have no implied start or delivery order. Use the
Explorer to browse features and add work. Expand Progress details for totals.

An epic explains the problem, desired outcome and success measure. Its
contributing features show each capability and scoped open work. Use New
feature to create under the epic or Manage release scope to include an
existing feature. View backlog keeps the current epic and release filter.

Feature pages explain capability, scope, exclusions, business rules and examples.
These edits leave revisioned PBI specifications untouched. Inspect delivery
work in place or open the feature backlog to change priority. New PBI starts
with the selected feature and release.

Owners and Editors can ask questions on epics, record decisions on features
and resolve either once. Resolved entries retain the original text, dates
and actors. Viewers can read them. Recent activity shows up to five recent
entries, resolutions and latest execution transitions for visible work. It
follows current ownership. Open a work item for complete execution history.
Open **Progress details** to switch between counts and estimated effort.
Choose **Create work** for a new PBI, epic, feature, release, sprint or product.
**New PBI** focuses the title and uses the selected feature when available.
Otherwise choose a feature or create one inline. New parents save separately
and remain if you cancel. The saved draft offers optional estimation and
sprint planning subject to product policy. **Done** keeps your current view
and filters. **Open PBI** navigates to the draft.
Create your first epic directly on the product. Under a release,
create or include an epic, then create or include a feature. Adding an existing
branch preserves its identity. Select a feature to create a draft PBI with
just a title. Use **Unscheduled** to start without a release. **By product**
shows the complete structure and creates unscheduled work.

The card labels the selected release as a draft. Publishing is not available
yet. Bookmark a specific selection using the URL, including its fragment.
Use Tab and Enter or Space on the separate disclosure and selection buttons.
Choose an ancestor in the breadcrumb to return to it. Drag the divider or
focus it and use the arrow keys to resize the explorer on larger screens.
The card keeps its height so the tree stays in place as you resize.

Open a PBI to see its **Planned release**. Owners and Editors can choose a
release or **Unscheduled** under **Move to**, then **Save assignment**.
The PBI keeps its feature and earlier bookmarks follow it. An empty branch
stays in the original release. If another planner changes the assignment,
review the refreshed plan before making a new choice.

## PBI specifications and tasks

Select a PBI title in the backlog, feature or sprint list, or use the eye
button on a sprint board card. The inspector shows the parent, status,
available execution actions, goal, criteria, task progress and planning.
Actions use the same confirmation, version and evidence checks as full detail. A failed specification read can be retried
inside the panel. Use **Open full PBI** for the complete specification.
Escape returns focus to the selected row without moving the list.
The full PBI opens with the goal, criteria and linked tasks. Supporting details
follow the tasks. Delivery evidence distinguishes the saved revision from
the latest execution event. Non-code submissions include the recorded revision
and policy when available. They do not establish criterion verification or
PBI approval. Planning and
history sit alongside the text on wide screens and below it on smaller
screens. Use **Back to backlog** or **Back to sprint** in the same visit to
restore the original selection, view and scroll position.

Open an editable PBI from the backlog or Explorer. Use the pencil beside
**Goal** to save that field alone. If a newer revision exists, compare the
saved goal before replacing it. The draft keeps its other fields, criteria
and tasks. Reviewed work must be reopened before changing its goal.

Each task points back to its PBI and shows its goal, change, limits and
linked criteria. Link one or more criteria in **Edit task**. On a PBI with
tasks, counts show coverage by task, independently of implementation or
acceptance. A missing link is explicit. Editing a criterion preserves its
identity and adding one never relinks existing tasks.

For the whole draft choose **Edit specification**. Owners and Editors
can save a partial draft with a goal, scope boundaries, domain rules, examples,
acceptance criteria and unresolved questions. Viewers can read saved drafts.
Each saved criterion keeps its number and links when its wording changes.

Tasks are optional. **Add task** creates work under the current PBI. Give the
task a name, describe the intended change and limits, and select any relevant
criteria. Reopen the task in the explorer to read or edit it. A task inherits
its PBI's release and has a bookmark that follows release changes. Selecting
a task in Backlog shows its parent PBI once.

Choose **Move to…** from the item actions to change a feature's epic, a PBI's
feature or a pending task's PBI. A planned branch stays in scope even when
empty. The destination joins the required releases. A task inherits its new
PBI's plan. Review both draft revisions and choose replacement criteria or
explicitly move without links. Started and reviewed tasks stay in place.

Each save checks the revision of the entire draft, including tasks. If another
person saved first, use **Review saved version** to compare without losing
your edits. Copy anything you want to keep before choosing **Discard edits
and use saved version**. Cancel abandons the current edit. Leaving with
unsaved changes asks for confirmation. A draft save grants no execution
authority.

## Finding work

Choose **Find** in a product or press **Ctrl+K** (**⌘K** on macOS) outside an
editor. Search by PBI title, reference or feature. The first 50 matches are
shown. Use the arrow keys to select, Enter to open or Escape to return.
An empty search lists product destinations. The search uses the loaded
product and never queries other workspaces.

## Backlog

Switch between **Structure** and **Backlog** to keep the current selection.
Choose the product to see all PBIs, including unscheduled work. New items
start at the top. Row numbers show product rank even when filters hide other work.
Choose **New PBI** to create work under a feature, or **Plan sprint** to open
Planning in the same scope. PBI references start with **P-** and tasks with **T-**.
The suffix uses five characters of the canonical ID, extending only when
items of the same kind collide in this product. A new collision can lengthen
an existing code. Use the full item link for a permanent bookmark.
Confirm a release or sprint change in its row. Transfers name both plans.
A conflict refreshes the current membership and requires a fresh selection.

Search by title, reference or feature. **Open** excludes done and cancelled items.
**No sprint** finds work without a sprint, regardless of release. **Clear filters**
keeps the selected branch. **Progress** shows the filtered distribution.
Under **Views**, choose **Needs review** for PBIs in review or **Blocked** for
open PBIs with unresolved task blockers. Give the current search, filter and
progress setting a name to reuse them on the current branch or another one.
Saved views expire when you leave this product or reload. Removing a view
leaves the active filters and work items alone.

Select a PBI title to inspect its details without leaving the list. Press
Escape or use **Close details** to return focus to that title. **Open full
PBI** switches to the item in Structure. On wider screens, drag the left edge
or focus **Inspector width** and use the left and right arrows. Press Enter
or double-click the handle to reset the width. The preference lasts until
reload. On a phone the inspector fills the screen.

Owners and Editors can edit the specification or add a task directly in the inspector.
Escape asks before discarding an edit and returns to the selected PBI. Empty
optional fields remain available in the editor and are hidden while reading.

Owners and Editors can expand **Edit planning** in the backlog inspector.
Save the release and estimate independently. Choose a sprint and confirm
the addition, or confirm removal from the current sprint. If the change
places the item outside the filter, its inspector stays open for review.
For scheduled work, choose **Transfer to** and confirm **Move**. Check both
sprint names. If another planner changed the assignment, review the refreshed
membership and choose again.

Owners and Editors can move an item up or down by one visible row. Hidden
items keep their positions in the product order. A move never assigns a
release. The list and inspector show the new order immediately. Further moves
are disabled while saving. If a save fails, review the refreshed list before
retrying.

For an exact position, choose **Change priority…** on a backlog row. Enter
a visible global rank and confirm **Save position**. In the Explorer, use
**Reorder…** for epics, features and tasks within their parent. This leaves
PBI priority unchanged. You can also drag a label onto another position
or onto a new parent to preview the move. Use **Move to…** for the same
parent change by keyboard or touch. Review the destination before saving.

Choose **Duplicate…** to review a copy and edit its name. Features and PBIs
can go under a different parent. A PBI starts at the top of the backlog with
fresh criteria and no tasks or assignments. A task copies its change and
limits within the same editable PBI. Epics, features and plans start empty.
History, approvals and evidence always stay with the original.

Owners and Editors can choose **Archive…** on eligible work. Review the
affected PBIs and tasks before confirming. The branch leaves active views,
search results and planning totals together. Its execution status and history
are preserved. Cancelled work remains in **All** until separately retired.
Open **Archive & trash** in the Explorer or on Products. Choose Trash or
Archive and restore the parent first. Independent retirements stay hidden.
Restoring a plan keeps current assignments. Moved children stay under their
new parents. Owners can recover a hidden product from Products.

**Delete…** previews nested items, planning references and protected work.
Only eligible unused items can move to Trash. A protected preview explains
why and offers Archive where safe. Confirmation checks the current branch
and execution history again. No records are permanently deleted.

When deleting an epic or feature, choose a destination to keep its children
active under another parent. A PBI can move unlinked tasks together. Move
linked tasks individually first to review their criterion links. Removing a
plan clears its active assignments and keeps the PBIs. Plans with started
or independently hidden members stay protected. Only Owners can retire a
whole product. Its name stays reserved for recovery.

**Undo** appears for 15 seconds on supported moves, priority and sibling
changes, and simple Archive or Trash actions. The server accepts only your
latest eligible operation in that product, once, within 30 seconds. Access,
parents and affected work are checked again. Undoing a move preserves
explicit release scope. Use **Archive & trash** for plans and branches whose
children were relocated. Restoring those does not undo later planning edits.

## Releases

Choose **Releases** for separate progress, estimate and sprint summaries.
Use **View scope** to drill down and **All releases** to return. Compare draft releases and
Unscheduled. Selecting a release keeps the current epic or feature when
planned there. Clear the branch to see the whole release. Include an existing
epic, then select it to include a feature. Planned branches stay visible
before any work is assigned. Open a PBI and choose **Edit planning** to move
it or return it to Unscheduled. Its priority and sprint stay independent.

## Sprint planning

Owners and Editors can set a positive whole-minute estimate in the PBI's
Structure view. Clear the field and save to remove the estimate. A planning
requirement blocks adding an unestimated PBI to a sprint. An execution
requirement permits planning. Neither rule prevents saving an incomplete draft.

**Planning** separates **Included** and **Product backlog** with scoped counts.
**Move from** identifies the current sprint before you confirm a transfer.
The board stacks on phones and fits up to six columns as space allows.

Open **Sprint** to see planned PBIs in backlog order for the selected branch.
Choose the product to include every release and unscheduled work. Switch
between Structure, Backlog and Sprint without losing the branch or selected
sprint. Viewers can inspect the plan.

The **Board** opens first. Use the **List** icon for included work. The estimate total
and missing count apply to the current selection. The sprint also reports
how many included PBIs are outside that selection.

Owners and Editors can create a named sprint and choose **Planning** to
see included work, backlog candidates and items in other sprints. Confirm
**Add** or **Remove** to change membership. To bring work from another
sprint into the selected plan, confirm **Move**. This changes both plans
together and applies the same estimate rule as an addition. Removal preserves the PBI, its
tasks, specification, release and priority.

## Generate the API client

For local development outside Docker, start the backend, install the frontend
dependencies, and run `pnpm generate:api` before running the frontend or
builds. The command reads the FastAPI contract at
`http://127.0.0.1:8000/openapi.json` and generates a Fetch SDK, TypeScript
types, and Zod 4 schemas in `src/api/generated/`. Git ignores that directory.
Rerun generation when the backend contract changes.

For checks without a running backend, install both modules' development
dependencies with `task install-quality-tools` from the repository root, then
run `task frontend:check`. This exports the local backend schema before running
the frontend checks. Running `pnpm check` directly does not generate the client.

Set `OPENAPI_SCHEMA_URL` when generating against a backend at a different
address. Generated requests use same-origin `/api` routes through the Vite
proxy during development.

Import schemas from `src/api/generated/zod.gen.ts` and use `safeParse` where
the app handles untrusted payloads. For example, `zHealthStatus.safeParse(data)`
validates the health response. Callers opt into runtime validation by using
the generated schemas.

### Server-sent events

Declare streaming endpoints with `text/event-stream` in the OpenAPI
response and describe the schema of each event's data. Hey API generates a
Fetch SDK operation whose `stream` can be consumed with `for await...of`.

Pass an `AbortSignal` and abort when the caller finishes or a React component
unmounts. Handle errors with `onSseError` and set `sseMaxRetryAttempts` per
operation. Use one attempt when reconnecting could repeat a side effect. For
streams that support resuming, send event IDs and handle `Last-Event-ID` on
the backend. Validate JSON payloads event by event with the relevant Zod
schema. Configure any reverse proxy on the streaming route to flush events
without buffering.

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Lint configuration

`pnpm lint` and `pnpm lint:fix` use the project version of Oxlint with
type-aware checks. Configure built-in rules and module overrides in
`oxlint.config.ts`. Keep JSX selectors in `lint/design.ts` and
the feature rules in `lint/features.ts`. Both sets of rules are tested
through the Oxlint CLI with the project configuration.

## Browser authentication regression

Generate the API client, then run `pnpm build`, `pnpm exec playwright install --only-shell chromium`,
and `pnpm test:browser`. The tests use Chromium virtual passkeys and controlled responses to exercise
sign-in, session expiry, account changes, and workspace permissions through the generated client.

### Sprint execution

Select **Sprint → Board** for the selected branch. The default view groups
cards by PBI status. Choose **Show individual tasks** to group tasks by
their own status. PBIs without tasks stay visible. Lane counts and the work
total refer to visible cards. Progress and estimates always refer to PBIs.

Expand a title for actions and history. The short identifier opens the full
item. The board keeps the exact status on each card. Only work awaiting
review belongs in **In review**. After review, **Implemented** groups
Implemented, Ready for test and Approved for release. These PBIs have passed
implementation review and still await acceptance. Each retains its exact
progress segment. The summary counts this group separately from underway
(In progress and In review) and done.

**Done** includes completed tasks in task mode and done PBIs. Completing the
last required task moves its parent to Implemented. Reopening work follows
the refreshed parent status. Implemented and Cancelled lanes appear only
when populated in the current selection. Mark the parent ready before starting its tasks.

The board and full item use the same server decisions. Submit code for
review or provide versioned evidence for an eligible non-code deliverable.
Reviewing work never accepts the PBI or publishes a release.

The tree carries stage summaries. Fetch the full timeline on demand. Send
both reviewed versions with each action and wait for confirmation. After a
conflict, review the refreshed work before choosing an action again.

### Lifecycle distribution

Open **Backlog** and select a product branch, release or unscheduled scope.
Switch between item counts and current PBI estimates in minutes. Each PBI
contributes once, regardless of its task count. Missing estimates contribute
only to counts. Check the coverage below the chart before comparing estimates.
A stage describes the outcome of that PBI. Implementation, acceptance and
delivery are separate decisions. The chart never marks a branch complete.

### Task blockers

Owners and Editors can report a task blocker or resolve it with context. Viewers
can read reports and resolutions. Overview and the inspector link to the affected
task while a report is open. Reports follow the task on a move and remain in its
history after resolution. They are informational and grant no execution actions.
The execution response supplies missing first-start requirements under the
effective policy. Only its allowed actions are offered.

### Saved specification versions

Open Version history from a PBI or task to inspect the read-only specification,
criteria, task links and execution decisions for that revision. Each new save
records its actor and time. The first edit of an older specification retains
its previous content without attributing it to the new editor. Unrecorded older
versions are unavailable. Task order alone is a presentation preference.
Hidden tasks stay hidden in historical views.

The action panel identifies the revision a new decision will use. Earlier
events and evidence stay attached to their original revisions. Reopen reviewed
work explicitly before changing protected content. Conflicting saves preserve
the proposed text for comparison with the latest saved version.

### Product Inbox

Open Inbox from the Explorer, Overview or Backlog. Only a title is needed.
Ideas stay outside delivery totals. Open an idea to read its history or edit
it. Owners and Editors can recover archived ideas from Inbox → Archived ideas.
Viewers can read active ideas.

Use Refine to create a draft at the top of the global backlog, or link a PBI
without changing its plan. The new draft starts with the idea's context as
its goal. An epic or feature you explicitly save stays if you cancel refinement.
Refined ideas retain their history and link under Refined ideas.

Backlog opens on Open. All includes done and cancelled PBIs. No sprint,
No release and No estimate each show open work missing that assignment
or estimate. Counts reflect the selected branch and search. Clearing filters
returns to Open without changing scope, planning or global rank.

Use View backlog on an epic or feature to retain that branch, including
an explicit release scope. Clear each scope with its chip. Planning keeps
the selected sprint and board mode. Browser Back restores the previous scope.

A selected sprint is only a view. Owners and Editors can set a goal, start
and end dates, and an advisory capacity in minutes with Edit plan. Start sprint
activates one plan per product. Existing plans retain their work and start
as Planned. An explicit sprint URL takes priority over the active sprint.

Sprint planning searches candidates by name, reference, feature or current sprint. The commitment includes work outside the selection. Missing estimates are counted separately and exceeding capacity never blocks planning. Transfers preserve release and backlog rank.

Board cards show open task blockers without changing execution eligibility. Focus or hover Next action for the server recommendation. Activation opens the review controls and still requires explicit confirmation. On touch, open the controls directly.

Individual task mode counts completed tasks separately from PBI progress. Items without tasks stay accessible in their own status lane and are labelled separately. Toggling keeps the selected parent and task.

Restoring a cancelled PBI from a closed sprint returns it to the unplanned backlog. The original cancellation remains in sprint history.

Owners and Editors can close an active sprint after reviewing all members, including items outside the Explorer selection. Done and cancelled work stays. Other PBIs move to a planned sprint or the unplanned backlog. Hidden members must first be restored. A closed sprint shows the original outcomes, independent of later edits.

Release plans allow a promise and a date without requiring either. Overview leads with the earliest target, falling back to name order for undated plans. Overdue compares calendar dates in the browser's local time zone. A target is never a publication date.

Release detail groups scoped work by recorded status. The whole-release assessment includes all visible branches, counts only Approved for release or Done as resolved and excludes cancelled work. Sprint scheduling is advisory. Missing verification is never treated as approval.

Release acceptance requires an Owner and trusted evidence for the entire candidate and current policy. Live acceptance stays blocked pending #27, #86 and #93. Isolated tests supply verified records only at the server decision boundary. A saved acceptance locks release membership and specification and execution revisions. It does not publish or deploy.

Publication history is read-only. Only a trusted reconciler can supply provider events against the exact saved acceptance. The API orders events by provider sequence, ignores identical retries and ends the history at confirmation. Conflicting identities or a mismatched acceptance leave publication unconfirmed. No provider writer is connected yet. Publication implies neither a deployment nor changes to PBI status.

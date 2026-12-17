# Backend architecture

Look for the capability that owns a change in `app/modules/<capability>`. Keep the
directory flat across capabilities. The import graph defines which capabilities
may depend on others. Health checks live in `app/platform/http/health.py`.
Keep entry points small and put changes in the owning capability.

## Adding a use case

Start with the files the operation needs. Prefer module-level functions. For
example, listing products requires an authorized workspace, a scoped query and
an HTTP response. The router can call the repository directly. Rescheduling a
backlog item also requires validating the destination and preserving its existing
relationships. A service coordinates those decisions in the same transaction.

| File | Ownership |
| --- | --- |
| `routers.py` | HTTP paths, dependencies, input mapping, response construction and API metadata |
| `schemas.py` | Pydantic HTTP request and response DTOs |
| `dependencies.py` | FastAPI providers for resources and authorized operations |
| `repositories.py` | Scoped queries, persistence, row locks and database-specific failures |
| `entities.py` | SQLAlchemy models, constraints, indexes and relationships |
| `services.py` | Business rules, invariants and coordination across operations when needed |
| `exceptions.py` | Capability failures independent of HTTP status codes |
| `public.py` | Explicit business operations and typed references consumed by other capabilities |

When a use case grows, move its related files together into a subpackage such as
`products/tree/`. Keep shared product rules at the capability root. Mirror the
capability structure under `tests/modules/` and keep cross-capability scenarios
under `tests/integration/`.

## Reference capability for small features

Start with `app/modules/products`. Follow `create_product` from `routers.py`
to `repositories.py`. The router accepts a Pydantic request and an injected
`EditContent` operation. The repository takes the operation and validated
values, scopes the insert to the verified workspace and returns the new ID.
The unique index resolves competing inserts. A duplicate raises
`ProductNameTaken`, a `ConflictException` with a stable code and public message.

Use `@raises` on capability endpoints and providers. Place it directly
above the function, below the FastAPI decorator. Declare repository or service
failures on the endpoint. Declare provider failures on the provider, including
the inner callable returned by a dependency factory. The decorator records
metadata without wrapping the callable.

During assembly, `declare_responses` walks the local FastAPI dependency graph
before router inclusion. It deduplicates declarations and builds response
models for simple public failures. Existing explicit bindings still control
private projections. Include-time dependencies and arbitrary calls in a
function body are outside this traversal. Attach dependencies to the router
or endpoint before assembly. Each application builds fresh routers and shares
a single model per failure across Identity, Authn, Authz, Workspaces, Products and the explorer.

For example, the workspace provider declares membership and permission failures.
An endpoint that changes a release declares `AssignmentChanged` and the missing
resource failure from locking the product. If the provider also declares that
missing resource failure, the client still receives one variant. Authn filters
origin failures for safe methods. Platform health probes keep their own responses.

Keep explanations of the wire format in `schemas.py` and database constraints
in `entities.py`. A single scoped query can go straight to the repository.
Introduce a service when several rules or operations need coordination.

The explorer uses `products.public` to lock the product, read an immutable
snapshot and update its icon or background in the same workspace transaction.
Product entities remain private. The application assembles the routers and
failure bindings, and Alembic imports the entities for metadata.

## Boundaries

- The application entry point assembles routers, failure bindings, event contexts
  and startup hooks. Alembic registers metadata against one declarative base.
  Keep both entry points outside business code. Only `app.main.create_app`
  assembles the complete exception registry. Never import
  the application or lifespan to describe an endpoint.
- Inject the verified operation into a protected endpoint. Keep authorization,
  locks, writes and session refresh in its transaction. Finalize before sending
  success. Repositories never commit independently. Keep services and repositories
  independent of HTTP DTOs and FastAPI.
- Import another capability through its root `public.py`. Keep package initializers
  free of re-exports. Return typed values that preserve ownership of mutable ORM
  entities. Keep dependencies one-way, for example Products → Workspaces → Identity.
- Grant narrow import paths for actual consumers when introducing HTTP providers,
  composition bindings or migration metadata. Add a positive and a negative test
  with each grant. Keep infrastructure independent of business capabilities.
- Introduce analytical access only for a demonstrated query. For example, a
  progress report may need a scoped projection from Backlog. Expose only those
  fields and allow only the named reporting repository to import that interface.
  No reporting module or access grant is created by default.

## Workspace authorization

`authz.public` defines workspace roles, permissions and the decision matrix.
It accepts a current role and a permission. Workspaces reads live membership
after acquiring any required write lock, translates denials to domain failures
and records authorization events within the protected operation. Membership
changes, last-owner safeguards and inviter checks stay in workspaces.

## Identity

Account facts live in `identity.directory`. An immutable `AccountInfo` describes
a record, including suspension status. Only a verified session supplies a
`Principal` with a verification time. An address lookup yields a candidate ID.
Lock the account and recheck ownership before using it. Keep directory reads
and writes in the caller's transaction.

Identity owns account records and verified addresses. Other capabilities call
`identity.public` for account operations. Credential material and session
state stay private to authentication.

## Authentication

`authn.public` verifies sessions and exposes credential and grant operations.
HTTP adapters receive the session cookie through `authn.dependencies`.
The application supplies `app/modules/workspaces/enrollment.py` through the
`WorkspaceOperations` protocol so authn never imports workspaces.

`authn.methods` owns passkey and password-plus-authenticator setup, sign-in
and fresh verification. Registration and passkey management use the same
WebAuthn verifier. The verifier returns a checked credential to its caller.
Only the registration flow can consume an enrollment or recovery grant.
Credential methods cannot import registration, proof delivery or recovery.

`authn.proofs` handles pending email challenges, scoped grants, registration
and recovery. It consumes a ceremony before attempting credential binding.
The binding transaction rechecks the grant and workspace authority, then
commits the account and membership or replaces credentials. Neither path
issues a browser session. Keep session issuance with sign-in.

First-run discovery reads installation state without issuing credentials.
The bootstrap lock serializes claims and completion. A deployed claim stores
the spent secret digest and a one-hour browser binding together. Every
subsequent setup action checks the current configuration. Secret rotation
invalidates unfinished setup. Only local development and tests on localhost
allow secret-free wizard access. With no mail configured the wizard accepts
only a passkey. The first account, workspace, Owner membership and permanent
bootstrap marker commit together.

For protected grants, `authn.proofs.setup` stores a browser digest and
prospective account ID under the grant. Grant locking serializes every setup
transition. Grant deletion cascades to unfinished setup. Only a scoped email
proof can unlock method selection. The final transaction assigns the unique
address, credentials, membership and recovery codes together. Existing users
instead prove their session and explicitly accept the invitation.

Authentication readers resolve credential and session ownership before locking.
Authentication writers acquire the account lock before credential changes or session
refresh. Grant consumption rereads the locked grant after the workspace or
account check. The ceremony operation commits its own atomic delete before
verification to prevent replay. Repositories never start these transactions.

Keep session refresh and membership changes in the caller's transaction.
Lock the account and session before workspace access. For invitations, lock
the workspace and recheck the issuer before locking the grant. Registering
an account commits the passkey, membership and grant deletion together.
Rate limits and challenge consumption commit separately so a rejected proof
cannot reuse a challenge. The operator entry point is
`python -m app.operator`.

## Accounts

The profile API uses `accounts.services` for name updates and private email
status. Both work without workspace membership. Authn verifies and locks the
session owner in the caller's transaction. Accounts checks the expected ID
before changing the name through identity. The same record supplies session
summaries and workspace member lists.

Accounts combines the verified address from identity with the unexpired
pending address from authn. Only a successful email proof changes the
verified address and revokes older recovery grants.

Accounts also exposes the signed-in user's Security page operations through
`authn.public`. Authn owns session-bound passkey registration, the
management UUID projection and the last-method check under the account lock.
Enrollment and recovery still require a grant and cannot consume an additional
passkey challenge.

Session management uses a separate UUID that survives token rotation. Authn
checks the expected account and current session under the account lock before
deleting other sessions. The management UUID cannot authenticate requests.
Only coarse display labels and timestamps accompany these IDs. Expiry uses
the same idle and absolute limits as request authentication.

## Invited registration

For #276, keep pending setup outside workspace access. Authn verifies the
scoped invitation and email proof. Identity resolves the account associated
with a verified address. Existing users still sign in and accept explicitly.
At completion, authn asks the workspace callback to lock the workspace and
check the inviter's live membership using authz. Workspaces applies membership
in the same transaction that consumes the grant. Keep these checks in the
completion path even when a preview has already shown the destination.

## Typed persistence

Product endpoints receive `ReadProducts` or `WriteProducts`. Their explicit
providers reuse the authorized operation and preserve the function-scoped
transaction. The provider annotations make permissions visible to FastAPI
and failure discovery. A factory that hides these annotations would lose that
information.

Repositories borrow a session. Use `_optional(statement)`, `_required(statement,
MissingError)` or `_list(statement)` for a single selected value per row.
The capability supplies the complete SQLAlchemy select, including scope, locks
and order. Single-result helpers detect ambiguous rows. A nullable scalar needs
its own handling when absence and SQL NULL have different meanings. Keep
multi-column projections, aggregates and conflict-aware returning statements
explicit. A generic ID lookup cannot express ownership or composite keys.
Only writers stage, delete, flush and refresh entities. Transaction control
belongs to the operation.

Use `translate_unique` only around a write that can fail immediately on a
known unique index. It matches SQLSTATE and the exact diagnostic name, chains
the original error and leaves rollback to the caller. Deferred constraints
stay at the transaction boundary.

## Product tree

The explorer lives in `app/modules/products/tree`. Its providers acquire the
workspace operation and lock the product through `products.public` before
injecting a `TreeReader` or `TreeWriter`. The locked root supplies the
product key for every query. Tasks and criteria use the verified specification
key. Composite lookups preserve SQLAlchemy identity-map semantics. The router dispatches each request variant.
`mapping.py` translates snapshot rows and specification edits at the HTTP
boundary. Services use typed values and product-local IDs to coordinate
mutations. Repositories own queries and writes in the existing transaction.

A release scopes an epic or feature through explicit links. Moving a PBI
preserves the original branch and records only actual assignment changes.
Sprint membership refers to the same PBI independently of its release.
Exercise these invariants in `tests/integration/test_tree.py`.

## Agents

`app/modules/agents/workflows/specification.py` runs the same workflow for
saved drafts and the synthetic smoke check. It accepts a model and a reader
bound to one PBI. It checks the current revision before inference, on every
tool call and before returning an answer. The tools in
`agents/tools/specifications.py` expose only section text and criteria.

`agents/routers.py` accepts browser questions through the private authn
route. The tree dependency binds a reader to the PBI and displayed revision.
Each invocation opens a fresh workspace transaction with the request session
and checks product and PBI access. No lock or database connection spans a
model call. Browser requests reuse the application's trace providers.

For terminal questions, `agents/client.py` reads the existing authenticated explorer endpoint. The
API retains ownership of session, workspace, product and PBI checks. The
reader projects the response onto the fields in `agents/contracts.py`,
excluding tasks and identifiers. Keep the model client and authenticated
API client separate. `agents/local.py` owns the LM Studio and tracing
lifetime. Scripts handle terminal input, sample data and trace verification.

## Workspaces

`app/modules/workspaces/dependencies.py` provides function-scoped FastAPI
dependencies. Choose `ReadContent`, `EditContent`, `ListMembers` or
`ManageMembers` according to the required permission. Pass the resulting
`WorkspaceOperation` from `workspaces.public` to business code. Its `db` and
`access` belong to one transaction. Use `Joining` for creation and invitation
acceptance, which verify the account before it has membership.

Workspace endpoints use `ReadWorkspace`, `EditWorkspace`, `ReadDirectory` and
`AdministerMembers` to narrow these grants to the required repository.
A content editor cannot obtain membership methods from the workspace writer.
Enrollment still supplies both membership key columns explicitly. Directory
projections keep their tuple mapping local. The owner check uses `_exists`
with its complete workspace and member predicates.

The provider exits before the response is sent so deferred database failures
can still become HTTP errors. Keep endpoint code free of transaction handling.
Write operations lock the workspace before reading the current membership in
a separate statement. This prevents a waiting writer from using a stale role.

## Platform

`app/platform` owns technical settings, the SQLAlchemy base, engine, session and
transaction helpers, failure primitives and observability. Its `http/` package
translates failures and records requests. Keep business-specific bindings in
the application. Platform code cannot import business modules or startup code,
even indirectly. Authn interprets the browser settings at the API, migration
and operator entry points. Compose continues to run `python -m app.postgres_metrics`.

Failure unions now place framework variants first and sort the remainder by
component name. This changes the generated union order once. Composition keeps
the previous 403 and 409 component names available as aliases. Each endpoint
retains its own response examples and headers. A binding can explicitly declare
static `Retry-After` delay seconds or a `WWW-Authenticate` challenge. These
headers apply only to that exception. No delay is inferred from retryability.

## Verification

Run `task backend:sync` after dependency changes, then `task backend:architecture`
from the repository root. The same check runs in `task backend:check` and CI.
When running from `backend/`, pass the configuration file explicitly with
`uv run --no-sync lint-imports --no-cache importlinter.toml`. Import Linter
does not discover this filename automatically.
Use `task backend:test-integration` for the disposable PostgreSQL suite.

The contracts in `importlinter.toml` enforce startup isolation, HTTP boundaries,
repository direction and direct router-to-entity restrictions. The custom
contract in `architecture.py` checks private imports and capability cycles by
ownership, including newly added capabilities. The architecture tests exercise
the production configuration against temporary packages.

## Extending the import contracts

| Consumer | Allowed public providers |
| --- | --- |
| Identity | None |
| Authz | None |
| Authn | Identity, Authz |
| Accounts | Identity, Authn |
| Workspaces | Identity, Authn, Authz |
| Products | Identity, Authz, Workspaces |
| Products explorer | Authz, Workspaces, Products |

The explorer is a private subtree. Its imports of product code must go through
`products.public`, including when new product files appear. For a new capability
such as Capacity, the checker automatically protects its implementation and
rejects cycles. Initially it can consume other root public interfaces. Record
its actual providers in `_PROVIDERS` to lock that direction. Existing capabilities
cannot import Capacity without a deliberate change to that table.

Use `_ALLOWED_IMPORTS` for exact exceptions. For example, to inject a verified
workspace operation into a Capacity endpoint, grant only the Capacity router
access to `workspaces.dependencies`. Test that import and the corresponding
rejection from a repository in `tests/architecture/test_imports.py`. Unused
grants fail the check. A file named `reporting.py` remains private.

Only `app.main` loads the lifespan and constructs `Application` from
`app.platform.http.application`. It supplies the failure registry, event
contexts, routers and authn response policy. From outside in, the policy
wraps request observation, which wraps FastAPI including its server error
handler. This preserves privacy and correlation on unexpected errors.
Each instance extends its own OpenAPI cache without starting a lifespan.

Only `app.__main__` imports the Typer CLI. Only the CLI can import the
ASGI and operator entry points. The Alembic environment and collector entry
points cannot be imported by application code. Alembic receives the
entity imports required to register metadata. The operator also registers
workspace entities for foreign keys. Keep other adapters out of these paths.

The HTTP contract covers conventional module names at any depth and the
specific business helpers listed in `importlinter.toml`. When adding a business
helper with a new name, include it in that contract.

## Code review

Review SQL ownership and scope, transaction completion, mutable values returned
across boundaries, dynamic imports and business decisions in routers separately.
Import checks cannot prove those properties. Compare offline OpenAPI output and
generated client contracts when moving endpoints.

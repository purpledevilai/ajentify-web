# ajentify-web architecture

Read this before you add or move code under `src/`. It describes the structure the app was
designed with in May 2026 and still has, so that a new feature lands in the same places as the
old ones. The import boundaries are enforced by `pnpm lint` (`eslint.config.mjs`); the rest is
convention, and it is on you to follow it.

Arrows read "may import". The diagram shows the main edges; the table under "Allowed imports" is
the complete list. Dashed arrows are undecided (see "Proposed, not yet agreed").

```mermaid
flowchart TD
    APP["src/app<br/>route groups, layouts, pages"]
    subgraph components["src/components"]
        CHAT["chat, chat-page<br/>Aj panel and the chat route"]
        BL["blocks<br/>application-aware pieces"]
        PR["primitives<br/>brand atoms, no app data"]
        UI["ui<br/>shadcn, generated"]
    end
    subgraph lib["src/lib (never imports components or app)"]
        AJ["aj<br/>Aj tools and shared shapes"]
        FEAT["feature folders, hooks, auth"]
        ST["stores<br/>one store + actions per resource"]
        API["api<br/>one module per resource"]
    end
    TY["src/types/api.ts"]

    APP --> CHAT
    APP --> BL
    APP --> AJ
    APP --> ST
    CHAT --> BL
    CHAT --> AJ
    CHAT --> ST
    BL --> PR
    BL --> ST
    BL --> FEAT
    PR --> UI
    AJ --> ST
    AJ --> FEAT
    FEAT --> ST
    ST --> API
    API --> TY
    APP -.->|"OPEN: resource with no store"| API
    BL -.->|"OPEN"| API
```

Each rule below is marked **explicit** (stated in a code comment, a config file or the folder
tree) or **inferred** (recovered by the 2026-12-16 architecture audit from the first commits
and from what the code still does everywhere).

## Layers

| Folder | What belongs there |
|---|---|
| `src/app` | Routes only, grouped by audience: `(public)`, `(auth)`, `(setup)`, `(oauth)`, `(dashboard)/app/<resource>[/<id>]` (explicit, the tree). A page composes blocks, selects from stores and calls actions. Files private to one route sit beside it (`_components/`, `_sections/`) and are imported by relative path. |
| `src/components/ui` | shadcn components generated into this folder (explicit, `components.json`). Do not hand-edit them or put application behaviour in them (inferred). |
| `src/components/primitives` | Hand-written brand atoms with no application data: `Button`, `Logo`, `ThemeToggle`, `BrandIcons`, `CodeEditor` (inferred). |
| `src/components/blocks` | Composed, application-aware pieces: the generic kit (`page-header`, `data-table`, `empty-state`, `confirm-dialog`, `builder-section`, `builder-page-header`, `copy-button`), the dashboard shell (`sidebar-nav`, `top-bar`, `org-switcher`, `user-menu`) and per-feature dialogs and sections. A block may read a store (inferred). |
| `src/components/chat`, `chat-page` | The docked Aj panel (`aj-chat-shell.tsx`) and the `/app/chat` route's UI. |
| `src/components/marketing`, `providers` | Landing-page chrome and the theme provider. |
| `src/lib/api` | `client.ts` (the one HTTP client), `errors.ts`, and one module per resource exporting one `<x>Api` object of thin calls over `api`. It does not know about stores: the auth token is injected (explicit, comment in `client.ts`). |
| `src/lib/stores` | zustand stores. One `<resource>-store.ts` per list resource built with `createListStore`, plus its `<resource>Actions`; builder stores; `auth-store`, `org-store`; `registry.ts`. |
| `src/lib/<feature>` | Pure helpers for one feature, no React UI: `agents`, `filesystems`, `integrations`, `jobs`, `mcp`, `oauth`, `org`, `schedules`, `session`, `telephony`, `chat-page`. |
| `src/lib/hooks` | React hooks shared by more than one page or feature (`use-job-poll`, `use-deletion-job`, `use-media-query`). |
| `src/lib/auth` | Sign-in flow: cookie, PKCE, providers, `use-require-auth`. |
| `src/lib/aj` | What the Aj assistant needs outside React: organisation-wide tool handlers (`<feature>-tools.ts`), result shapes (`tool-result.ts`), summaries, hand-over intents. |
| `src/lib/utils.ts`, `lib/utils/`, `lib/constants/` | Leaf helpers. They import nothing but each other and types. |
| `src/types/api.ts` | Every API shape, hand-written (inferred). |

The root `ajentify.json`, `prompts/` and `schemas/` are the manifest of the Aj agent itself.
`AGENTS.md` documents that manifest, not this code.

## Allowed imports

| Layer | May import from `src` | Lint |
|---|---|---|
| `components/ui` | `components/ui`, `@/lib/utils` (explicit) | error |
| `components/primitives` | `components/ui`, `components/primitives`, `@/lib/utils` (inferred) | error |
| `components/blocks` | `ui`, `primitives`, `blocks`, `lib/stores`, `lib/hooks`, `lib/<feature>`, leaf helpers, `lib/api/errors`, `types` (inferred) | `app`: error. `lib/api` modules: warning, OPEN |
| `components/chat`, `chat-page` | what `blocks` may, plus `blocks` and `lib/aj` | `app`: error |
| `app` | any `components/*`, `lib/stores`, `lib/hooks`, `lib/auth`, `lib/aj`, `lib/<feature>`, leaf helpers, `lib/api/errors`, `types`; its own route's files by relative path (inferred) | `@/app/...`: error. `lib/api` modules: warning, OPEN |
| `lib/stores`, `lib/aj`, `lib/auth`, `lib/hooks`, `lib/<feature>` | `lib/*`, `types`. Never `components` or `app` (inferred) | error |
| `lib/api` | `lib/api`, `types` (explicit). Lint also tolerates the leaf helpers | error |
| leaf helpers, `types` | each other | `components`, `app`: error |

- Nothing imports from `src/app` (inferred: zero such imports since the first commit).
- `lib/api/errors` (`getErrorMessage`, `getErrorCode`, `ApiError`) is not a data call. Any layer above `lib/api` may import it.
- Cross-folder imports use the `@/` alias. `../` appears only between a route's private files.
- Test files (`__tests__/`, `*.test.*`) are exempt: they mock API modules and reset stores by path.
- When lint refuses an import, move the code to the layer where the import is allowed. Do not add
  an `eslint-disable` comment, a relative path that dodges the pattern, or an entry in the
  exception list in `eslint.config.mjs`.

## How data reaches a page

`lib/api/<resource>.ts` -> `lib/stores/<resource>-store.ts` -> page. The store comment is explicit
("call the API and reflect the result in the store so the index updates without a refetch"); that
pages never import an API module is inferred from the first commits.

```ts
// src/lib/api/agents.ts (abridged): thin calls, types from @/types/api
export const agentsApi = {
  list: (org_id?: string) => api.get<GetAgentsResponse>("/agents", { query: { org_id } }),
  update: (agent_id: string, body: UpdateAgentParams) => api.post<ApiAgent>(`/agent/${agent_id}`, body),
};

// src/lib/stores/agents-store.ts (abridged): the list, then the mutations
export const useAgentsStore = createListStore<ApiAgent, "agent_id">({
  name: "agents",
  idKey: "agent_id",
  fetcher: async () => (await agentsApi.list(useOrgStore.getState().activeOrgId ?? undefined)).agents,
});
export const agentsActions = {
  async update(agent_id: string, body: UpdateAgentParams) {
    const a = await agentsApi.update(agent_id, body);
    useAgentsStore.getState().upsert(a); // reflect the server's answer; no refetch
    return a;
  },
};
```

- A page reads with one selector per field (`useAgentsStore((s) => s.data)`, `loaded`, `loading`,
  `error`, `ensureLoaded`) and calls `ensureLoaded()` in an effect keyed on the active org id.
  Never subscribe to a whole store or return a fresh object or array from a selector (inferred:
  no app store is read any other way).
- A page or block mutates through `<resource>Actions`, never by calling `<x>Api` and patching
  the store itself. Mutations are not optimistic: the store changes after the server answers.
- Outside React (Aj handlers, other stores) use `use<X>Store.getState()`.
- `createListStore` registers every store for reset on org switch and logout (explicit,
  `registry.ts`). A hand-written store must call `registerStore` itself. `auth-store` and
  `org-store` are the two stated exceptions.
- `lib/stores/prefetch.ts` lists the stores warmed after sign-in and on org switch. Add a store
  there only if it should load on every dashboard visit; `phone-numbers` and
  `integration-types` load on demand.

## Page shapes

**List page** (`app/(dashboard)/app/<resource>/page.tsx`; copy `documents/page.tsx`) (inferred):
`PageHeader` + `DataTable` + `EmptyState`. Local state is table state (`query`, `sort`,
`bulkMode`) and transient flags such as `creating`. "New" calls `<resource>Actions.create(...)`
and routes to the builder. Deletes go through `ConfirmDialog` or the table's bulk action.

**Builder page** (`app/(dashboard)/app/<resource>/[<resource>_id]/page.tsx`; copy
`tools/[tool_id]/page.tsx`) (inferred from three instances): the draft lives in its own store,
`lib/stores/<resource>-builder-store.ts`, not in `useState`:

- state `form` (the draft) and `original` (the saved baseline), plus `hydrating`, `saving`,
  `saveError`, `notFound`;
- `init(id)` reads the row from the list store; `setField(key, value)` edits `form`;
- `isDirty()` compares `form` with `original`; `save()` goes through `<resource>Actions` and
  resets both to the server's answer; `discard()` restores `form`; `reset()` is registered
  with `registerStore`.

The page renders `BuilderPageHeader` (name, description, unsaved badge, Discard and Save) over
`BuilderSection`s. Large sections are blocks, as `agent-schedules-section` and
`agent-phone-number-section` are.

**Pages stay small** (inferred; the first pages were 70 to 324 lines and no limit was ever
stated). Put a dialog or a section in a block, a pure function in `lib/<feature>`.

## Naming, types, tests

- Files are kebab-case. Stores are `use<X>Store`, API objects `<x>Api`, mutation objects
  `<x>Actions`, hooks `use-<name>.ts` (inferred; consistent since the first commit).
- API shapes live in `src/types/api.ts`: `Api<Entity>`, `Create<Entity>Params`,
  `Update<Entity>Params`, `Get<Entities>Response` (inferred). Do not declare a request or
  response type in an API module, a store or a component. Component prop types stay in the
  component file.
- Tests sit in a `__tests__/` folder beside the code they test; vitest with jsdom (explicit,
  the tree). Page tests mock the API module (`vi.mock("@/lib/api/<resource>")`), run the real
  stores on top and render the real page. Moving a file under `lib/api`, `lib/stores` or
  `components/blocks` means updating the `vi.mock` path strings that name it.
- Before opening a pull request: `pnpm typecheck`, `pnpm lint`, `pnpm test`. CI runs the same three.

## Where does a new X go?

| New thing | Where |
|---|---|
| Resource (an API entity) | Types in `src/types/api.ts`. `src/lib/api/<resource>.ts` exporting `<resource>Api`. `src/lib/stores/<resource>-store.ts` exporting `use<Resource>Store` (`createListStore`) and `<resource>Actions`. |
| List page | `src/app/(dashboard)/app/<resource>/page.tsx` in the list-page shape. Add the link in `components/blocks/sidebar-nav.tsx`. |
| Builder page | `src/app/(dashboard)/app/<resource>/[<resource>_id]/page.tsx` plus `src/lib/stores/<resource>-builder-store.ts`. |
| Dialog | `src/components/blocks/<name>-dialog.tsx`, built on `components/ui/dialog`. The page owns the open state; the dialog reads stores and calls `<x>Actions`. A plain confirmation uses `ConfirmDialog`. |
| Aj page action | In the page: describe state and the action in `useGetPageData`, handle it in `useDoPageAction` (both from `@ajentify/chat`), one registration of each per page. Call the same handler the button calls; return `fail` / `waitingForUser` from `@/lib/aj/tool-result`. |
| Aj tool (works from any page) | Handler in `src/lib/aj/<feature>-tools.ts`, added to `createAjToolHandlers` in `components/chat/aj-chat-shell.tsx`, declared in `ajentify.json`, listed in `prompts/aj.md`. `components/chat/__tests__/aj-manifest.test.ts` fails when the three disagree. |
| Shared hook | `src/lib/hooks/use-<name>.ts`. A hook only one feature uses goes in `src/lib/<feature>/`. |
| Pure helper | `src/lib/<feature>/<name>.ts` with its test in `__tests__/`. Generic helpers go in `src/lib/utils/`. |
| shadcn component | Generate it into `src/components/ui`. Brand variants go in `components/primitives`. |

## Known exceptions

These exist today. Do not copy them, and do not treat them as precedent.

- **Layer imports, allow-listed by file in `eslint.config.mjs`:** `components/ui/dialog.tsx`
  imports `@/lib/aj/panel-inset`; `lib/stores/tool-builder-store.ts` imports
  `@/components/blocks/json-schema-editor`.
- **Pages that import a `lib/api` module** (lint warning, OPEN): under `app/(dashboard)/app/`:
  `page.tsx`, `billing`, `contexts/[context_id]`, `filesystems/[filesystem_id]`, `mcp/callback`,
  `organization`, `stages/[stage_id]`, `usage`, `webhooks`. Outside the dashboard:
  `(auth)/{callback,reset-password,sign-up,verify-email}`, `(setup)/create-organization`,
  `(oauth)/oauth/authorize`.
- **Blocks that import a `lib/api` module** (lint warning, OPEN): `agent-chat-session-dialog`,
  `billing/{auto-topup-card,plan-card,plan-picker}`, `clone-stage-dialog`,
  `connect-integration-dialog`, `context-chat-session-dialog`, `create-organization-dialog`,
  `delete-account-dialog`, `delete-organization-dialog`, `deletion-job-dialog`,
  `filesystem-explorer/{explorer-tree,file-view}`, `filesystem-import-dialog`.
- **Chat components calling the API directly** (not linted): `components/chat/aj-chat-shell.tsx`
  and `components/chat-page/chat-page.tsx` import `api` and API modules and call
  `/context-history` inline.
- **Detail pages without a builder store:** `stages/[stage_id]` and
  `mcp-connections/[mcp_connection_id]` keep the draft in `useState`; `filesystems/[filesystem_id]`
  is an explorer, not a form. `documents/[document_id]` re-implements `BuilderPageHeader` inline.
- **List page without `DataTable`:** `contexts/page.tsx` hand-rolls its table.
- **Hand-written stores:** `contexts-store` (paged) and `schedules-store` (keyed by agent) exist
  because `createListStore` only does flat lists. The three builder stores are copies of one
  another; there is no builder factory.
- **Types declared in API modules:** `lib/api/billing.ts`, `contexts.ts`, `organization.ts`,
  `api-keys.ts`, `auth.ts`.
- **PascalCase files:** `app/(public)/_components/*` and `app/(public)/_sections/*`.
- **Hand-written files in `components/ui`:** `password-input.tsx`, `password-requirements.tsx`.
- **Aj wiring inline in `page.tsx`:** 24 of the 28 dashboard pages; it is 1,147 of the 2,161
  lines of `agents/[agent_id]/page.tsx`. See the proposal below before adding more.
- **Unused files:** `components/blocks/agent-card.tsx`,
  `components/blocks/context-chat-session-dialog.tsx`, `components/ui/avatar.tsx`,
  `components/ui/separator.tsx`, and four sections in `app/(public)/_sections`
  (`ContextWindowSection`, `EmbeddedChatSection`, `TestingFrameworkSection`, `VoiceSection`).

## Proposed, not yet agreed

Nothing in this section is a rule yet. The owner decides.

- **OPEN: the shape of `components/blocks`.** It is flat today, with three feature subfolders
  (`billing/`, `filesystem-explorer/`, `json-schema-editor/`). Options: keep it flat; sort it
  into `kit/`, `shell/` and `features/<feature>/`; or move to `src/features/<feature>/`. Until
  decided, add blocks where their neighbours are and do not create new top-level folders.
- **OPEN: may a page or block import a `lib/api` module when the resource has no store?**
  Options: allowed (billing, deploy, usage, organisation, auth stay as they are), or a violation
  (each gets a store or an actions module). Lint reports these as warnings in the meantime: 36
  imports on 2026-12-16 (18 in 15 route files, 18 in 14 blocks). Do not add one for a resource
  that has a store.
- **Proposal: Aj page wiring belongs in a hook file beside the page** (`use-<page>-aj.ts`: the
  argument schemas, the page-state builder and the action handler), not inline in `page.tsx`.
- **Proposal: shared scaffolds** for the repeated shapes: a list-page hook and wrapper, a
  builder-store factory, `useUnsavedChangesGuard` and `useBackNavigation` hooks.

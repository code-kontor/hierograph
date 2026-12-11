# hierograph-web

Run all commands from this directory (`hierograph-web/`). shadcn/ui components
live in `src/design-system/ui/` (add via `pnpm dlx shadcn@latest add <component>`).

The web UI is the **companion** to the agent session, not its replacement: it
visualises and explores what is hard to show in a terminal. The agent opens it
with links into a given state. Before adding a feature, ask whether the agent
can do it just as well in a session; if so, it doesn't belong here.

## Design system

Style UI with the IDE design system's tokens (`src/index.css`) and the
primitives in `src/design-system/ui/`, never ad-hoc colors or spacings:
[`docs/design-system.md`](docs/design-system.md).

## Architecture

Feature verticals under `src/` with enforced import boundaries
(`eslint-plugin-boundaries` + dependency-cruiser). The vertical list, public
files and allowed edges live in `eslint.config.js`; the dependency table in
[`docs/architecture.md`](docs/architecture.md).

- `frame` is the app shell every screen is rendered into. **Screens never
  import each other, and the frame never imports a screen.**
- **No barrel `index.ts`** — import public files by direct path
  (`@/<vertical>/<File>`); intra-vertical imports are direct paths too.
- **Never loosen, disable or add exceptions to the boundary rules to make
  `pnpm check` pass.** A failing check means the _code_ is wrong (wrong
  direction, deep import, misplaced file) — fix the code. Widen a rule only for
  a genuinely intended new edge, and update `docs/architecture.md` in the same
  change.

## Code style

Not lint-enforced — mind these; everything else `pnpm check` auto-fixes:

- Component props: always a named type, never inline
  (`type XProps = {…}` + `function X({…}: XProps)`).
- Compose class names with `twMerge(…)`, not template strings.
- No `void` in front of a function call (no fire-and-forget
  `void promise()` — await it or handle the promise).
- No inline `.map()` in JSX — write components out explicitly.
- **React Compiler is on** (manual `useMemo`/`useCallback`/`memo` are
  lint-blocked). Caveat: destructured prop defaults (`function C({ a = 1 }: P)`)
  make the compiler bail out on the whole component
  (babel-plugin-react-compiler 1.0.0). Where stable identities matter, make the
  prop required or default in the body.

## Checking

After changing code run `pnpm check` (Prettier + ESLint auto-fix + `tsc`; it
modifies files). Check-only: `check:ts`, `check:prettier`, `check:lint`,
`check:architecture`.

pnpm is pinned in `package.json` (`packageManager`); without a global pnpm,
run it through corepack (`corepack pnpm …`).

## TanStack Query

- `queryFn` as a **method** in `queryOptions`, not an arrow property.
- In `useMutation` `onSuccess`, take the client from the 4th param
  (`context.client`), not `useQueryClient`; return the `invalidateQueries`
  promise (combine multiple with `Promise.all`).

## GraphQL

- Endpoint: fixed relative `/graphql`. The Hierograph server serves the UI and
  `/graphql` from the same origin; in development the Vite dev server proxies
  `/graphql` to the server on port 8765 (override with
  `VITE_GRAPHQL_PROXY_TARGET`, see `vite.config.ts`).
- Write documents inline with `graphql()` from `@/graphql/generated`; no
  `.graphql` files.
- Query colocation: each vertical owns `queries.ts` (document + `queryOptions`
  factory). Query-key first part = vertical name. Requests go through
  `execute()` (`src/graphql/client.ts`).
- **Graph queries are keyed by the graph scope**: `graphQueryKey(vertical,
scope, ...)` with `scope = useGraphScope()` (`@/frame/GraphScope`), and
  `enabled: scope !== undefined`. A new graph generation then refetches them;
  never invalidate graph queries by hand.
- `src/graphql/generated/` is committed and **never hand-edited**. After a
  new/changed document: `pnpm codegen`, then typecheck (`pnpm codegen:watch`
  for ongoing work). The schema is read from the server's schema files
  (`codegen.ts`).

## Testing

- Config is in `vite.config.ts` (`test.projects`), no `vitest.config.ts`.
  `unit` = `*.test.{ts,tsx}` (node, no DOM); `browser` = `*.browsertest.{ts,tsx}`
  (Vitest browser mode, Playwright/Chromium).
- `pnpm test` (both, headless), `test:watch`, `test:unit`, `test:browser`,
  `test:headed` (visible). Screenshot baselines in `__screenshots__/`
  (committed) — update with `pnpm test:browser:update`.
- **Node ids are stable**: an id names the same node across reloads of the
  graph, so tests and links may use ids directly.
- Use `renderWithQueryClient` / `renderWithRouter` (`@/testing/render`); MSW
  intercepts GraphQL and fails a test on an unhandled request. Recorded
  fixtures live in `src/testing/fixtures/` and are never edited by hand —
  re-record with `pnpm fixtures:record` against a server serving
  `examples/fixture-app` (see the README there). Scenarios: `default`,
  `no-graph`, `updating` (`handlersFor` in `src/testing/msw/handlers.ts`).
- Harmless: an occasional `CancelledError` console line from query cancellation
  on teardown — never fails a test, safe to ignore.
- Strategy: [`docs/testing-strategy.md`](docs/testing-strategy.md).

## Routing (TanStack Router, file-based)

- The UI is served under `/ui/` (Vite `base`); the router's `basepath` follows
  it (`import.meta.env.BASE_URL`).
- `src/routeTree.gen.ts` is generated — never hand-edit.
- New route = create an **empty** file under `src/routes/`, run
  `pnpm routes:generate` (fills empty files with boilerplate), then add content.
  `__root.tsx` uses `createRootRouteWithContext`.
- Run `pnpm routes:generate` after every route add/rename/delete, before the
  typecheck.
- **Each screen owns and validates its own search params** in its route; the
  root route owns only frame-level params. Params ending in `_ids` are
  comma-separated id lists (`subject_ids=42,43`), handled by the shared codec
  (`src/routing/searchCodec.ts`); a single node id ends in `_id`.
- A navigation that stays on the screen (`to: "."`, only the search changes)
  passes `resetScroll: false`. Otherwise the router scrolls the page to the
  top after it renders, and an open popover is left where it was.

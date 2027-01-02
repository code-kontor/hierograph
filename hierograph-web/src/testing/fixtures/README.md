# GraphQL test fixtures

This directory holds **recorded GraphQL responses** the browser tests run
against. MSW (`../msw/handlers.ts`) answers every GraphQL request from these
files, so the tests need no running server.

**Never edit the JSON files by hand.** They are generated: re-record them.

## What is recorded

One file per operation and scenario:

| File                        | Scenario   | Recorded from                    |
| --------------------------- | ---------- | -------------------------------- |
| `<Operation>.json`          | `default`  | a server serving the fixture-app |
| `<Operation>.no-graph.json` | `no-graph` | a server without a graph         |

Each file is `{ operation, scenario, entries: [{ variables, data }] }`. The
operations are listed in `record-fixtures.ts`: `GraphStatus` and
`HierarchyViews` (the frame), `ServerStatus` (the frame's status panel) and `ViewExclusions` (the start
screen), without variables and in every scenario; and the hierarchy tree's `HierarchyTreeRoot`
and `HierarchyTreeChildren`, with variables and only in the `default` scenario.
They hold the complete tree of the fixture-app, in the scanned hierarchy and in
the `layers` and `locations` views, one entry per expandable node, each level asked for as the
screen asks for it (in dependency order, a type's members in source order).
`HierarchyArcs` holds the arcs between the visible rows for every state the
tree tests pass through: the paths in `record-fixtures.ts`, expanded one node
at a time. A test that expands another path needs that path added there.
`DependencySet`, `DependencySetChildren` and `DependencySetPage` hold the
dependency pane of a few selections in the scanned hierarchy (`lib`, `app`,
`isolated` and the module of the fixture-app, and `app` with `lib` and
`alpha` with `beta` as groups): every level of the three trees that can be
opened, and both lists (each asked for whole, as one page of 2,000); for the groups also each side pick's
trees, lists and the selected nodes it reaches, and the Selection tree for a
user and a used node picked together. For `lib` and `app` also
every node's path (`DependencyPickPath`: a link naming a pick opens the
trees down to it) and every node picked in a tree (the trees it marks, the
lists narrowed by it),
and the incoming list for a user picked together with a part (types). For
`lib`, both directions shown, also the filter states the filter chip's tests
pass through (`filterStates` in `record-fixtures.ts`: the kind filter `calls`
and an ignored node in each tree, then one dropped after the other): the
trees, the lists, the filtered sizes (`DependencyDirectionSizes`), an empty
list's hint (`DependencyEmptyHint`) and what each tree's ignored nodes remove
(`IgnoredDependencies`); with them the graph's kinds (`DependencyKinds`), each
marked node (`IgnoreMarks`), and the arcs of the scanned hierarchy under the
kind filter (`HierarchyArcs`). A test that sets other filters needs them
added there. For `lib` also its self-references shown with the others and alone
(the sets, the trees, the lists, a search, and the references per kind,
`DependencyKindCounts`). And
every node's path in the scanned hierarchy, which ⌘-click in the hierarchy
tree asks for. A test that selects or picks another node needs it added there.
`HierarchySearch` holds the hierarchy's search for a few terms in the scanned
hierarchy, and `DependencySearch` the dependency trees' for `lib` and `beta`; a
test that searches for another one needs it added there.
`StructureNodePath` holds every node's path in both views: the hierarchy
tree's selection is the structure map's root, and any row can be selected.
`StructureCells` also holds the map rooted at each container, collapsed, for
a type selected in the tree.
`NodeCopyDetails` holds what the Copy submenu asks for, for every node of the
scanned hierarchy but the members: its ancestors and, for a type of the
fixture-app, where its source file is.

The `updating` scenario (the graph updater busy) can't be recorded reliably; the
handlers derive it from `default` by changing only the graph's state.

## Where the data comes from

The server serves the **fixture-app** (`examples/fixture-app/`), a deterministic
example project with known structure, its hierarchy views (one valid, one
deliberately invalid) and a declared but uncompiled test artifact.

Responses are **normalised** before writing (`normalize.ts`): the workspace
path becomes `/fixture-app`, and times, process id, port, version, commit,
URL origins and the JVM's metrics get fixed values. So re-recording unchanged data yields identical
files, and a diff means the schema, the queries or the fixture-app changed.

## Recording

Prerequisites: the Hierograph build installed (`mvn install -DskipTests` at the
repository root), and port 8765 free.

1. **Write the fixture-app's manifest:**

   ```bash
   cd examples/fixture-app
   mvn compile io.hierograph:hierograph-maven-plugin:0.4.0-SNAPSHOT:manifest
   ```

2. **Record the `default` scenario.** Start the server in `examples/fixture-app`
   and, once it is ready, record from `hierograph-web/`:

   ```bash
   java -jar ../../hierograph-server/io.hierograph.server/target/io.hierograph.server-0.4.0-SNAPSHOT-exec.jar
   pnpm fixtures:record
   ```

3. **Record the `no-graph` scenario.** Stop the server, start it again pointed
   at a manifest that doesn't exist, and record:

   ```bash
   java -jar ../../hierograph-server/io.hierograph.server/target/io.hierograph.server-0.4.0-SNAPSHOT-exec.jar \
     --hierograph.graph.manifest=.hierograph/no-manifest.json
   pnpm fixtures:record --scenario no-graph
   ```

Another server URL: `HIEROGRAPH_GRAPHQL_URL=http://localhost:8080/graphql`.

## Adding an operation

1. Write the query with `graphql()` in the vertical's `queries.ts` and run
   `pnpm codegen`.
2. Add it to `OPERATIONS` in `record-fixtures.ts`, and to `RECORDED` in
   `../msw/handlers.ts`.
3. Record both scenarios.

If a test needs data the fixture-app doesn't have, grow the fixture-app in a
new top-level package (see its README) and re-record; never edit a fixture.

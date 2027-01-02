# Frontend Architecture

The frontend is organised into feature _verticals_ as top-level folders under
`src/`. Each vertical owns a specific screen or shared concern. Dependencies
between verticals flow only in the directions listed in the table below — the
dependency graph is a DAG (directed acyclic graph), i.e. the DSM is
lower-triangular.

## Verticals

| Vertical        | Scope                                                                                                                            |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `frame`         | the app shell every screen is rendered into                                                                                      |
| `hierarchy`     | the hierarchy tree and its layout, shared by the screens                                                                         |
| `start`         | the start screen (`/`)                                                                                                           |
| `structure`     | the levelized structure map (`/structure`)                                                                                       |
| `design-system` | domain-agnostic UI components and tokens (depends on no vertical)                                                                |
| `graphql`       | data-access platform (GraphQL client and generated code)                                                                         |
| `routes`        | thin route wiring                                                                                                                |
| `routing`       | shared search-param codec (comma id lists, enum guards) for the router; the links the agent shows in the open UI (`uiEvents.ts`) |
| `testing`       | test infrastructure                                                                                                              |

## Allowed Dependency Direction (DAG)

| From                                 | May import                                                                              |
| ------------------------------------ | --------------------------------------------------------------------------------------- |
| app (`main.tsx`, `routeTree.gen.ts`) | `routes`, `routing`, `graphql`, `design-system`                                         |
| `routes`                             | `frame`, `hierarchy` (`selection.ts`), `start`, `structure`, `routing`, `design-system` |
| `start`, `structure` (screens)       | `hierarchy`, `frame`, `graphql`, `design-system`                                        |
| `hierarchy`                          | `frame`, `graphql`, `design-system`                                                     |
| `frame`                              | `routing`, `graphql`, `design-system`                                                   |
| `design-system`                      | (nothing internal — only itself)                                                        |
| `graphql`                            | (nothing internal)                                                                      |
| `routing`                            | (nothing internal — only `@tanstack/react-router`)                                      |
| `test` / `testing`                   | anything                                                                                |

The `frame` owns what applies to every screen. Screens are verticals like
`start`: they may import the `frame`, never each other, and the `frame` never
imports a screen. What several screens show, but the frame doesn't, is a
vertical of its own below the screens: `hierarchy`, the hierarchy tree
(docs/structure-root.md).

## Folders

| Folder               | Holds                                                                                                                                                                                        |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/frame/`         | `AppFrame`, the graph status and its panel (`ServerStatus`), the hierarchy view menu, the graph scope, the screen registry type, the context menus' Copy submenu (`CopyMenu`), frame queries |
| `src/hierarchy/`     | the hierarchy tree, its arcs and queries, its selection params, the layout with the tree beside a screen                                                                                     |
| `src/start/`         | the start screen, its query and display helpers                                                                                                                                              |
| `src/structure/`     | the structure map, its queries and label helpers                                                                                                                                             |
| `src/routes/`        | one file per route; `__root.tsx` holds the screen registry and the frame-level params                                                                                                        |
| `src/routing/`       | the search-param codec                                                                                                                                                                       |
| `src/graphql/`       | the client (`execute`) and the generated documents and types (`generated/`)                                                                                                                  |
| `src/design-system/` | shadcn components (`ui/`), layouts (`layout/`), small hooks                                                                                                                                  |
| `src/testing/`       | render helpers, MSW handlers and worker, the recorded fixtures and their recorder                                                                                                            |

## Adding a screen

A screen registers with the frame in four places; the frame itself doesn't
change.

1. **A vertical** `src/<screen>/` with the screen component and its
   `queries.ts`. Graph queries are keyed with
   `graphQueryKey("<screen>", useGraphScope(), …)` and wait for the scope.
2. **A route** `src/routes/<screen>.tsx` (create it empty, run
   `pnpm routes:generate`), rendering the screen and validating the screen's
   own search params.
3. **A registry entry** in `SCREENS` (`src/routes/__root.tsx`): `path`, the
   navigation `label`, `needsGraph`, and optionally `keepOnViewChange`: the
   search params that don't depend on the hierarchy view. The frame builds the
   navigation from it and shows a message instead of a screen that needs a
   graph while none is loaded.
4. **Boundary rules** in `eslint.config.js`: an element for the vertical, its
   public files in `PUBLIC`, a rule like the one for `start`, and the vertical
   added to what `routes` may import. Update the tables in this document in
   the same change.

## The frame

`AppFrame` renders the header (on the left the logo, then behind a divider the
session's context: the project the server serves and the graph status;
navigation from the screen registry; on the right undo and redo
(`HistoryButtons`: the browser's Back and Forward over the navigation
steps, see Routing; each tooltip names its step, `Undo: Pick
hierograph-graphstore in Uses (Back)`; the caret, or a right click on Undo,
opens the history menu, the last 20 steps newest first, the current one
checked and the ones Redo brings back muted above it, a click jumping there
with `history.go`; first `Clear History` and a divider: the history starts
again at the current state, `Cleared the history`, Undo and Redo stopping
there and the menu listing nothing before it, as the History API can't drop
entries, the browser's own Back still going further), the hierarchy view menu and,
for a screen with a `helpUrl`, a book icon that opens its page on
hierograph.io in a new window) and the matched screen. As the window narrows,
the project's name is cut first, then the status shows its dot alone (below
`lg`), then the logo leaves only its tile (below `md`). It owns:

- **The graph status.** It polls
  `server { workspace viewsVersion commit artifacts graph { state update generation } }`
  every 5 s (`frame/queries.ts`), paused while the tab is hidden, with an
  immediate check when it becomes visible again. A new `generation` means a
  reloaded graph; a new `viewsVersion` that a view document was added, changed
  or removed, for example by the agent, which doesn't change the generation.
  Artifacts not compiled yet and a server built from uncommitted changes need
  attention: with the graph loaded, the indicator then names the first of
  them instead of "Graph loaded" ("1 artifact not compiled yet", "+1" for
  each more), with a warning sign in place of the green dot; its tooltip and
  the panel list them all.
- **The status panel.** Clicking the graph status opens a popover
  (`ServerStatus`) with a tab each for the graph (state, generation, load
  time, counts; the first), the workspace and its graph
  source (with the artifacts not compiled yet), the server, and its JVM (heap against its limit and what the
  last collection kept, threads, CPU load, garbage collection). Below the
  graph's facts, for a hierarchy view with exclusions, what the view excludes
  (`ExcludedNodes`, from `views { excludedCount excludedNodes }`): an info
  `Notice` marked "Excluded" with a crossed-out eye, one line with the counts,
  and on "Show them" the outermost excluded nodes, named and sorted as the
  tree names its rows (the names and icons in `design-system/graph`, shared
  with the tree), scrolling on their own.
  A click opens it on the tab that explains what the indicator shows: the
  graph when there is none or the server can't be reached, the workspace for
  artifacts not compiled yet, the server for uncommitted changes, otherwise
  the graph. The open tab is
  the frame-level search param `status` (`graph`, `workspace`, `server`,
  `jvm`; validated by the root route), so a link can open it; opening,
  switching and closing are view state, replacing the entry. Its query
  (`ServerStatus`) runs only while the panel is open, polled like the graph
  status and keyed by the graph generation.
- **The graph scope.** `useGraphScope()` gives a screen the scope its graph
  queries run in: the graph `generation`, the hierarchy `view` and, with a
  view, the `viewsVersion`. Every graph query puts it into its key with
  `graphQueryKey(vertical, scope, ...)` and waits until it is defined
  (`enabled: scope !== undefined`). Within one generation the cache never goes
  stale (`staleTime: Infinity`); a new generation refetches everything, and a
  changed view document everything in a view, with no manual invalidation.
- **The hierarchy view.** `view` is the only search param of the root route,
  kept across screen switches (`retainSearchParams`). The frame checks it
  against the server's views, fetched again with every new generation or
  `viewsVersion`, so a view defined after the page was loaded can be chosen at
  once. It shows a message, with a way to drop it, for an unknown or invalid
  one. The header's `HierarchyViewMenu` shows the current view and chooses
  another on every screen: the scanned hierarchy first as `default` (not a
  view name, so choosing it drops `view=`), then the views under their
  source's label ("Project views", "Runtime views"). Every row has the same
  structure: the name (with a "restructuring" badge), then the same fields
  for all (its groups, and what it excludes by the kind of its outermost
  excluded nodes), then its description, at most two lines with the whole
  text on hover. An invalid view is listed with its problems but can't be
  chosen. Choosing one stays on the screen and
  restores it as it was last left in that view, keeping only the params the
  screen names in `keepOnViewChange` (none yet): the tree of another view
  starts collapsed.
- **Messages instead of a screen.** A registry entry says whether its screen
  `needsGraph`. Without a graph, or when the server can't be reached, the frame
  shows a message instead of such a screen; the start screen doesn't need a
  graph and stays visible.
- **Screens come back as they were left.** The frame remembers each screen's
  own search params, per hierarchy view, in memory, and its navigation links
  restore them: going back to a screen finds the tree or the map with the
  same nodes open and the same selection (on the map: pinned, too).

## The start screen

The start screen (`/`, "Dependencies" in the header) is where the UI opens.
`StartPage` is the hierarchy tree of the current hierarchy view and, beside
it, the dependencies of its selection (#77); the view is chosen in the header,
and the server's state, with what the view excludes, is in the header's status
panel. On wide screens the tree is on the left and the dependencies on the
right (30/70 until the user moves the split, which the browser keeps; the
dependencies' own split, trees above the list, is 40/60); narrow screens
stack them. On a wide screen the hierarchy collapses to a rail at the left
edge, to make room for the dependencies: with the button in its title bar, by
dragging the splitter to the edge, or by double-clicking the splitter. The
rail names the selection and brings the hierarchy back. The collapse is the
start screen's search param `hierarchy_collapsed` (view state,
replacing the history entry; the panel following the URL writes nothing), so a link can open the page with it; the URL wins over the layout the
browser remembers.

- **The dependencies** (`DependencyTrees`) are a pane with three trees for
  the selection (`selected_ids`: one node, or a group of them taken together;
  a selected cycle asks for rows instead), read
  left to right from source to target: "Used by", the sources of its
  incoming dependencies; "Selection", the selected nodes, open, complete (the hierarchy
  tree's own levels); "Uses", the targets of its
  outgoing dependencies. A group's tops are its nodes in the order selected,
  its sentences name "the selected nodes", the heading its size (the names as
  its tooltip), and a pick in a side tree keeps dark only the selected nodes
  it reaches. The dependencies are the selection's two dependency sets
  (`NodeSet.incomingDependencies` / `outgoingDependencies`, for one node the
  same as `Node`'s, #79: those crossing the border around all the selected
  nodes, the ones between them left out; for one node,
  its boundary). Those left out, the self-references (both ends in the
  selection, #110), are a choice in the pane's header, beside the kind filter
  (`SelfReferencesMenu`, `Self: off`, `on` or `only`: `Hide`, `Show`, `Show nothing else`), in the URL as
  `dependency_self_references` (`include`, `only`; hidden without it), kept
  from node to node, cleared with the selection and by `Reset view`. Every
  request for the sets sends it (`selfReferences`, nothing for the default),
  so trees, lists, counts and searches agree. A self-reference is in both
  sets, so it is in both lists, and "Used by" and "Uses" hold the selection's own nodes
  too; what adds the two sets up (the kind filter's numbers, what the
  Selection tree's ignored nodes remove) counts it once (`shared`). The cycle marks
  compare the sets without them, and the hierarchy's arcs don't show them. A
  type's references to itself aren't in the graph. Each tree scrolls on its own; a side without dependencies
  says so. So that the side trees aren't taken for the hierarchy (with it
  collapsed, "Used by" sits where it was), the pane's title names the
  selection ("Dependencies of lib"), with the button that clears the
  selection (the hierarchy only announces it, `SelectionAnnouncement`, for
  screen readers: the name isn't repeated on screen). Clearing the
  selection, there, with `Esc` or in the hierarchy, also clears the picks
  and every filter (the kinds and the trees' ignored nodes), which otherwise
  stay from node to node; a chosen view stays. And each row of "Used
  by" and "Uses" counts the selection's
  dependencies it holds, with the references in its tooltip
  (`filteredChildrenWithCounts`), which the hierarchy never shows. The trees are three equal columns;
  arrows between the titles point the way the dependencies go, and each
  title's tooltip says what its tree holds. A switch in the pane's title bar, `Auto` and three small icons in one outline (the selection as a line, one arrow up to it, past it, away from it: Incoming, Both, Outgoing), Incoming's set size before its icon and Outgoing's after it (so the icons stand together), each under the filters without picks; the shown one on the secondary selection's fill, edged (not the blue of a filter: a view is none), the names as their tooltips; a radio group with one tab stop and the arrow keys. The three columns stay in every view, so nothing moves: "Incoming" empties the "Uses" column, "Outgoing" the "Used by" one, each leaving its heading muted (a click shows both) and the arrow into it muted. The arrows between the columns are a mouse shortcut to the views (`DirectionArrow`, no tab stop: the switch is the keyboard's way): with both shown, a click on the arrow between "Used by" and "Selection" shows Incoming alone, on the one between "Selection" and "Uses" Outgoing; a muted arrow shows both again; the arrow of the view shown is only an arrow. The headings are labels, the long explanation as their tooltip; the list keeps one tab, a plain heading. A pick on the hidden side stays in the URL, ignored, and is back with its side; with one side shown, picking there leaves it. The view is the search param `dependency_direction` (`incoming`, `both`, `outgoing`, replacing the history entry). Without it the view is automatic, by the selection's sizes without filters: both for a selection with incoming and outgoing dependencies, otherwise the one side it has, incoming for one without any, and the page never writes the param. The switch is one radio group of four options, exactly one selected: `Auto` first, selected while the view is automatic and showing the icon of the view it resolved to (`Automatic view, showing both directions`), then the three views, one selected while chosen; a click on `Auto` (or the arrow keys onto it) goes back to the automatic view. A click on a view's segment, an arrow, a muted heading or an offer chooses a view, also the one shown automatically: it stays for every node, through another hierarchy view and a reload; clearing the selection (the pane's clear button, or in the hierarchy) goes back to `Auto`. A chosen one-sided view without dependencies stays and offers the other side in the list ("Show 13 incoming dependencies"). The hierarchy's arcs keep both directions, the hidden one's dimmed. `Reset view` (WP7), after the clear button in the pane's title while there is a selection and anything narrows or steers the dependencies (a pick, a tree's marks, the kind filter, the Focus, a chosen view), clears all of them in one navigation step, `Reset view`; the selection and the hierarchy's and trees' open rows stay, and its tooltip says what goes (`Reset view: clears 1 pick and 1 ignored node`). The pane's `?` lists the trees'
  gestures and what the greyed rows mean.
  - **The trees**: "Used by" and "Uses" are the sets' sides
    (`filteredChildrenWithCounts` on a set, `SOURCE` or `TARGET`, with
    `compact`; the marks use the same field on the narrowed set);
    "Selection" is the hierarchy tree's levels below the node. All are
    folded and labelled exactly as the
    hierarchy tree (#63: the server's display children, the label relative
    to the row above, the skipped packages in the title and description),
    loaded a level at a time, stopping at types. Each level is in the
    hierarchy tree's order for the same parent (dependency order, from the
    same cached level query), External Types last at the top level. A row
    counts the dependencies (pairs of types) it holds; with both directions
    shown the Selection tree's rows count them apart, incoming then
    outgoing, in two right-aligned columns under `in` and `out` (a side
    without any `0`, subtle), each column as wide as its widest visible
    number or its label (`CountColumns`); the name gives way first. Each tree's open rows are in the URL
    (`used_by_expanded_ids`, `selection_expanded_ids`, `uses_expanded_ids`,
    the rows below its tops), so a link restores them; the Selection tree's
    tops, the selected nodes, start closed and open like any row (kept in
    `selection_expanded_ids`).
    Selecting another node drops them with the picks.
  - **A row's context menu** (right-click): the Ignore items first, then
    Reveal the pick, Expand all and Collapse all, then Select, then Copy.
    Select (`Select the N picked` on one of several picks, which it selects
    together), makes the row the selection, as selecting it in the
    hierarchy tree would: the picks and the trees' open rows go, the kind
    filter and a chosen direction stay, and the hierarchy tree opens down to
    it (its display ancestors, `predecessors(compact: true)`, added to
    `expanded_ids`) and scrolls it into view; disabled on the selection
    itself. The list's menus neither select nor ignore: they offer `Focus`, `Pick in the trees` and Copy. `Pick in the trees` (after `Focus`) makes a line's nodes the picks of their trees: a group's node (on the selection's side a module or package above the selected nodes: the selected nodes in it), a row's type, both ends of a dependency line; on one of several selected lines `Pick the N selected in the trees`, their nodes together. It replaces those trees' picks and drops the third tree's, as picking in a tree does; the picks narrow the list and show in its picks chip. `Focus` (first in the menu of a group header, a type row and a dependency line) is a filter of its own (on one of several selected lines `Focus on the N selected`, their nodes together), apart from the marks: per tree the nodes it keeps (`used_by_focus_ids`, `selection_focus_ids`, `uses_focus_ids`), the dependencies' sources in their tree and their targets in theirs (a type row's near types together; a group header's node in its tree, or its rows' types if the Selection tree doesn't have it, and all its dependencies' other ends in theirs); a focused tree keeps only them and the rows above (`toServerFilter`: the graph's root ignored, they kept, the root from a focused node's path). A new Focus replaces the one before, a tree whose end is a selected node isn't focused, and a new selection drops it. It has its own badge after the list's chips, `Focus: OrderController → Order ×` (the × drops it alone). While it is on, the view is the Focus's (`dependency_focus_direction`): the direction of the list it was set from, over the page's own view (`dependency_direction`, or the automatic one), which stays as it is; a view chosen meanwhile, `Auto` too, changes the Focus's view only, and the page's view is back when the Focus goes. Setting or dropping a Focus is a navigation step (see Routing), `Focus KindFilter → KindAliases` or `Drop the focus`, so Undo goes to the Focus before, and Redo to it again. A Select, from a menu or a click, Enter or Space in the hierarchy tree, is one too (`Select hierograph-server`, `Add UnknownIds to the selection`), so Undo returns to the previous selection with its picks. On a row that can open, Expand all opens it and
    everything in it down to the types (its levels loaded first, then opened
    at once); Collapse all closes them. Copy (every row) copies its names
    and paths.
  - **Picking** a row (a click; the chevron opens it) keeps what it connects
    to dark in the other trees and fades the rest (half opacity: name, icon and count; weight carries
    no state), the trees staying complete, and narrows the lists
    to it: `used_by_pick_ids`, `selection_pick_ids`, `uses_pick_ids`, a navigation
    step (`Pick hierograph-graphstore in Uses`); a click on the tree's only pick drops it. A picked row never looks
    hovered (WP4): the pick's fill (`state-selected-secondary-bg`, oklch
    0.89) is darker than hover's (0.955) and stays under the pointer, its
    bar as before; its name keeps its weight (no bold: weight carries no
    state); while picks narrow a
    direction, the hierarchy's arcs they leave out dim as the hidden
    direction's do (`ArcPicking.isMuted`). ⌘- or
    Ctrl-click (#96) adds a row to its tree's picks or takes it out, a row
    above or below a pick replacing it; a tree's picks narrow together (a
    dependency stays when its end is in one of them). Picks in "Used by" and "Uses" coexist (WP2, D4): a plain click replaces
    only its own tree's picks; a Used by pick narrows the incoming list, a
    Uses pick the outgoing one. The parts stay. On a row that is
    one of several picks, the menu's Select acts on all picked rows ("Select
    the 2 picked"). The row's menu starts with `Focus` (`focusPicks`): the
    three trees narrow to their picks, the Focus of the list's menu with a
    tree's picks as its nodes (a tree without picks stays whole), the row
    joining its tree's picks if it isn't one ("Focus on the 2 picked"), in
    one step (`Focus on the 2 picked`), the page's view unchanged; then
    `Ignore nodes…` (`/`), the way into ignoring, which the checkboxes do,
    each its own. A user marks the parts
    of the selection it uses, a used node the parts that use it (with picks on
    both sides, the parts connected to either); a part marks its users and what it uses. The
    marks are the set narrowed by the picks (`filteredDependencies`, then
    `filteredChildren`), asked for below the connected rows only. A pick is a filter,
    not the hierarchy's selection, so it is marked with a dark grey 4 px bar on
    a grey fill (the secondary selection tokens), not the selection's blue. Picking a user opens the list's
    incoming tab, picking a used node its outgoing tab. A link that names a
    pick opens its tree down to it (the pick's display ancestors,
    `predecessors(compact: true)`) and scrolls it into view. A closed row
    above the pick hides the filter, so it carries the pick's bar without
    the fill ("contains the picked node"), and its menu's "Reveal the pick"
    opens the rows down to it. Selecting another node in the hierarchy drops
    the picks.

- **The dependency list** (`DependencyListPane`) is a pane below the trees (the
  right column is split; narrow screens
  stack it last) with the tabs "Incoming dependencies" and "Outgoing
  dependencies", each narrowed by the picks on its side (incoming: the user
  and the Selection tree's pick; outgoing: that pick and the used node; each chip is named after its tree). The tab is the start
  screen's search param `dependency_list_direction` (`incoming`, `outgoing`; validated
  in `routes/index.tsx`), so a link can open one; switching is view state,
  replacing the history entry, and the first tab leaves no param behind. Each tab shows its
  set as a grouped table (#106, `DependencyTable`, the model in
  `dependencyGroups.ts`, with delta 1): one row per type at one end of
  the dependencies, their sources or their targets, the dependencies with
  that type merged. The switch `Source | Target` at the end of the count line
  chooses the end (`RowSide`); a list starts with the one across from the
  selection (incoming the sources, outgoing the targets), the other has the
  selection's own types. Everything below holds for both. A row's first line has the type's
  name, what the grouping leaves to say (a package, or `module › package`;
  cut off from the left, before the name), the types at the other end
  (`used by 3 types`, incoming `uses 3 types`; one type that isn't
  dominant, the near side of at most half the list's dependencies, by name,
  `used by ManifestWriterTest`, and the row doesn't open), a bar of its
  references by kind group (the kind filter's groups, `--hg-kind-*`; hidden
  below a list width of 480 px) and the references; the second line all its
  kinds (`calls 12 · parameter type 10`; ties in the kind filter's order).
  Under a kind filter a row counts only its kinds. The rows are in groups by
  module (an external type by its package), by package, or none, in
  `Group ⌄` after the switch: with the side six combinations; internal groups first; the module
  groups in the order the dependency trees list the modules (the hierarchy
  tree's top level, dependency order), the other groups and the rows the
  heaviest first or by name. The column header says what the list is of,
  `<selection> → uses` or `<selection> ← used by`, on the selection's side
  `<selection> · types that use others` or `· types used by others` (the selection as the
  trees' panel title names it), the name's sort key, and `References`.
  Side, grouping, sort and the open groups and rows are in the URL, per list
  (`incoming_list_…`, `outgoing_list_…`: `_side`, `_grouping` (an older link's `source` is the
  selection's side, not grouped), `_sort`, `_expanded`,
  `_toggled_groups`, `_toggled_ids`; `listState.ts`), so a reload or a link
  shows the same table; the open groups and rows go with the selection
  (`TREE_ROW_PARAMS`), side, grouping and sort stay. A group header
  has the trees' icon of its node and counts as the count line does,
  `<d> dependencies · <r> references` (`d` the dependencies its rows stand
  for, so the groups add up to the count line; the number of types only in
  its accessible name). Every group and row starts closed, an
  overview of the groups (a deliberate choice, against revision 2's open
  start); `Expand all` in the count line (left of `Group ⌄`) opens every
  group, once all are open every row; `Collapse all` the reverse; without
  groups and a row that opens, neither shows (`Expansion`: each part's
  default, open or closed, and what was toggled since). A row's › opens it
  to its dependencies, a line per type at the other end: the role (`used
by`, `uses`), the type and its package, the kinds in a column of their
  own, the references; their context menu copies the dependency, a row's the
  type. Lines can be selected, several at once: a click selects a line (a click on the one selected line unselects it), ⌘- or Ctrl-click adds or takes out one, Shift-click and Shift with the arrows select the lines from the anchor (the line last clicked), Esc (taken before the page's step back) unselects them all, and moving with the keys selects the line moved to (`aria-selected`, the pick's fill); a click on a
  button in it (the chevron) leaves the selection as it is. Then the trees
  fade every row none of their dependencies runs through, as for a pick (both: a
  row stays dark only if both keep it). They run through both ends of each
  and every node above them (the ends' `predecessors`,
  `DependencyListEnd.path`; `ListHighlightContext`, page state, never in the
  URL); another tab or selection drops it. The table is
  a tree grid (groups, rows, lines; arrows, Home, End),
  the list's full width. It needs the whole set: it asks for it as one page of
  up to 2,000 (`DEPENDENCY_GROUP_LIMIT`). A larger set isn't listed: in the
  table's place a message says how many dependencies there are, that the
  list groups at most 2,000, and to narrow it by picks, ignored nodes or the
  kind filter; no side switch, no grouping menu, no Expand all (grouping on the server:
  #107).
  Above it the count with
  the references they stand for (`references`; while picks narrow the list,
  `183 of 241 dependencies`, the second the set's size without the picks, as
  the direction switch counts it; the plain form when they remove nothing), at most two chips of one shape, and the
  grouping menu, or the paging (#99). The picks chip covers the picks of the list's two trees
  (one by name and tree, `Pick: hierograph-graphstore (Uses) ×`, several by
  number, `4 picks ×`; WP3): its label lists them by tree in a popover, each to drop, and
  its title names them a line per tree; its × drops them, the third tree's
  stay. The filters chip covers the filters that narrow the list
  (`listFilters`: the kinds, the ignored nodes of its two trees; one in words,
  `Ignored: External Types (Uses) ×`, `Kinds: 12 of 16 ×`, several by number
  and parts, `2 filters: 1 ignored, kinds ×`), listed the same way, its × clearing them; a filter of the
  other side's tree isn't counted and stays at its column's heading. Names
  in a chip are shortened in the middle to 28 characters; the title has
  them whole. What narrows only the other tab (the other side tree's picks
  and ignored nodes) follows the chips as a muted link, `+1 pick, 1 ignored
on Outgoing`, that shows that tab. `Esc` drops the picks of all three trees, never a
  filter. The page is local and starts over with each narrowing.

- **The tree** (`HierarchyTree`) of the current hierarchy
  view, folded like the structure map (`children(compact: true)`, #63): a
  chain of lone packages is one row, its last package, whose label's tooltip
  and the row's description name the packages it stands for (every label's
  tooltip has the node's full name; a long label is cut in the middle,
  keeping its end, `MiddleTruncated`, so siblings that differ at the end stay
  apart). It loads level by level as nodes are
  expanded, with queries keyed by the graph scope. Its open rows and its selection are the start
  screen's search params `expanded_ids` and `selected_ids`, or
  `selected_cycle_ids` for a cycle (both navigation steps; an older
  link's `selected_id` is read as a list of one). It has
  no pin: what to look at is explored in the dependency pane, so a click in
  the tree always selects one row. ⌘- or Ctrl-click (⌘/Ctrl+Enter or Space,
  and the row's menu) adds a row to the selected rows or takes it out: they
  are taken together as a group. A row can't be grouped with one above or
  below it in the hierarchy: adding it drops those (their display ancestors,
  `DependencyPickPath`, tell). A collapsed row above a selected one carries
  the selection's bar without its fill ("contains the selection"); its
  menu's "Reveal the selection" expands the rows down to it. Each level's siblings are in
  dependency order (`orderedAdjacencyMatrix`: those depending on the others on
  top), dependency cycles marked with a bar; the tree ends at the types (their
  members' dependencies aren't resolved yet). Directly to the right of the labels, `TreeArcs` draws, for the
  selected rows only (a group's arcs those crossing the border around all of
  them), thin bracket arcs to the visible rows it depends on and
  that depend on it (rows whose children aren't shown, External Types and its
  rows included), each with an arrowhead on the row depended on: with the
  order to the right, against it to the left and dashed; what the row uses
  blue, what uses it in a lighter grey (`--hg-arrow-quiet`), whichever way
  they run; quiet (1 px) as context, at full strength (by weight) while the
  pointer is over one of their ends. On each side, what the row uses and what uses it run in lanes of their own, each set evenly spaced and the smaller one centred on the larger (the shortest span innermost, so the brackets nest; closer together when they don't fit, never on one line). With a selection the arcs take one fixed width
  beside the labels, however many lanes they need (WP5: labels shorten alike
  for every selection; `--arc-gutter` on the rows, none without a
  selection), reaching out less when a label would get narrower than 120 px;
  more lanes share it, closer together. An arc whose end outside the
  selection is ignored in its tree (the start screen's `ArcSettings.ignoredIn`:
  the nearest marked of the row and the rows above it) is dotted and faint,
  its tooltip ending `(ignored in Uses)`. A pick the hierarchy doesn't show
  (below a closed row) counts for the row above it that it shows, and a pick
  above a row for the row: the arc to it is the picked one. With several
  selected rows their arcs to one row can merge into one (`mergeBySelection`:
  one lane per row outside, the weights summed, the other rows branching off
  it; only the selected rows' own arcs), hovering one of its rows bringing it
  to full strength; a trial, off unless
  `localStorage["hierograph.arcs.merged"]` is `on`.
  Selecting a cycle bar draws instead the arcs between the cycle's members
  (rows inside an expanded member counted to it), in the bar's colour: the
  whole cycle, with the edges that close it against the order. It measures the
  rows marked `data-frontier` whenever the tree changes and loads their
  dependencies in one query. The tree follows the design system's interaction
  model without zoom and pan: hovering traces nothing; a click selects a row
  or a cycle bar (again, in the empty space, Esc or the clear button in
  the dependencies' heading clears it). A click left of a row's name (its indent, chevron or
  icon) expands or collapses it without selecting it; a double-click on the
  name expands or collapses it and leaves it selected. A right
  click opens the menu of a row, a bar or an arc, each item with its gesture.
  The `tree` element is focusable, its active descendant the keyboard's
  cursor, walked over the rows as drawn (→ ← and `+` / `−` expand and
  collapse). The pane's `?` lists the gestures.

  The search (`HierarchySearch`, #104; `docs/tree-search.md`): the header's
  search button, ⌘K or Ctrl+K anywhere on the screen (`HierarchyLayout`,
  which expands a hierarchy collapsed to its rail first and keeps the
  search's state), or `/` in the tree (in the dependency columns `/` stays
  their edit mode). The field takes the title's place, a `combobox`; what it
  finds is shown in a window that floats over the tree, as a tree of its own:
  the matching rows and their display ancestors, all open, in the tree's
  order. The tree underneath stays as it is. The field, the window and the
  keys are the shared `design-system/graph/TreeSearch`, which knows no query;
  its logic is in `searchResult.ts`. The rows come from
  `rootNode.children(compact: true).matchTree(text)` in the tree's view,
  asked 150 ms after the last keystroke, from 2 characters on, at most 100
  hits with the total of all. The query labels them as the tree does
  and puts External Types last.
  `MarkedLabel` marks every occurrence of the term and shortens a label away
  from the first; a row found only by its qualified name shows that after its
  label. ↓ ↑ move from hit to hit, starting at the best one; Enter, or a click
  on any row, jumps to it: it is selected with one history entry, the tree
  opened down to it (the rows above it in the result added to
  `expanded_ids`), scrolled to the middle and the term marked in it until the
  selection or the keyboard moves on. Esc clears the field, then closes it
  and returns the focus, without touching the selection. The text is kept
  while the screen is open and is not in the URL.

  Each dependency tree with rows has the same search (`DependencySearch`): a
  magnifier in the column's heading, or ⌘K while the focus is in the column.
  Its rows come from `NodeSet.matchDependencyTree`, so it finds what the tree
  shows, under the kind filter, the ignored nodes and the directions; without
  a match it offers the hierarchy's search for the same term. Enter or a click
  opens the tree down to the row and picks it alone, in one history step, and
  focuses it, the term marked until the focus leaves it. Enter or Space on a
  focused row toggles its pick. One search is open at a time on a screen: `HierarchyLayout` holds which
  (`TreeSearchesContext` in `treeSearches.ts`, a public file of `hierarchy`).

## The structure map

`StructurePage` (`/structure`, needs a graph) shows the hierarchy tree
(`hierarchy`, as on the start screen) and beside it the levelized structure
map. The map follows the tree's selection: it opens down to the selected
node and selects its box, and a box selected on the map is selected in the
tree. The map's root (`root_id`, or a cycle's `root_cycle_ids`), the node
whose structure it shows instead of the whole hierarchy, is chosen from a
container's menu in the tree or on the map, or a cycle bar's menu; a
breadcrumb in the map's title leads back up. The selection goes along when
switching to the start screen and back (`docs/structure-root.md`). The map is the levelized structure map of the
current hierarchy view (its look in
`structure-map.css`): every container's children in rows by level,
bottom first, so a box sits above what it uses; the members of a cycle
together in a red tangle frame, in their own rows; and only the dependencies
against the levels drawn, as dashed arrows in the cycle colour. Selecting a box traces what it
uses (accent) and what uses it (grey) among the visible boxes, with rings and
arrows, and greys out the rest. It follows the design system's interaction
model (`docs/design-system.md`, "Interaction").

- **Data.** The root and each expanded container load their levelization
  over the folded children (`node(id) { children(compact: true) {
levelization } }`, #61, #63), keyed by the graph scope; `mapModel.ts`
  builds the visible map from them: the boxes, the open containers' rows, the
  frontier (boxes whose content isn't shown) and the feedback dependencies.
  The server folds a chain of packages that each hold nothing but the next
  package into one box, its last package, at every level; the box is named
  relative to its container (`io.hierograph.server` in a module, `server.mcp`
  in `io.hierograph`), and its tooltip names the packages it stands for
  (`compactedFrom`). A dependency handed to the map is placed at where the
  folded map shows its ends (`displayNode`, `predecessors(compact: true)`). The first selected box loads the matrix over the
  frontier (`orderedAdjacencyMatrix`) for the weights.
- **Interaction.** Hovering traces nothing. A click selects a box (again,
  on the canvas, Esc or the pane's selection status clears it), a
  double-click expands or collapses it, a right click opens the menu of a
  box, an arrow or the canvas, each item with its gesture. The canvas is the
  `tree`: focusable, its active descendant the keyboard's cursor. The arrow
  keys move to the nearest box that way as drawn (`boxToward`, an open
  container by its name bar), Home and End in reading order (`boxOrder`),
  `+` / `−` expand and collapse. The pane's pin keeps the selection whatever
  is clicked (the start screen's tree has none). The pane's `?` lists the gestures.
- **Layout.** A box takes a share of its row by how many boxes are visible in
  it, and is never narrower than its content; a map wider than the pane
  scrolls. The arrows are measured from the boxes whenever the map changes or
  is resized (`mapArrows.ts`, the template's routing).
- **Given dependencies.** `dependency_ids` hands the map a set of
  dependencies (`<source>-<target>`, a source's targets grouped as
  `<source>-<target>.<target>`; at most 200), e.g. from the agent's
  `structure_map_link`. `givenDependencies.ts` parses them and, once
  `aggregatedDependencies(pairs)` has resolved their ends (with their
  ancestors in the view) and weights, places each between the visible boxes
  its ends lie in; the arrows are the `given` role, dashed against the levels
  in place of the feedback arrow. Without
  `expanded_ids`, the map opens just far enough that every dependency's ends
  lie in different boxes and writes that into the URL (once per set);
  `given_only` (the pane's "Only these" switch) draws only these: the map keeps only the boxes they join and the
  boxes around them (`restrictModel`), laid out compactly. Once they are drawn
  where they stay (expanded and loaded), the map zooms and scrolls to the
  boxes they join (at most 100%) instead of fitting the whole map, once per
  set; a zoom control brings them back. Next to fitting the map, another
  zooms to the selection: the selected box and the boxes its arrows end at. Where a set comes from
  is kept apart from how it is drawn, so a named set (#59) is one more source
  of pairs.
- **URL.** `expanded_ids`, `selected_id`, `selection_pinned`,
  `dependency_ids` and `given_only`: selecting, pinning, the given
  dependencies and the root are navigation steps; expanding, following the
  tree's selection and a link's first expansion are view state, validated in `routes/structure.tsx`.

## Router context & data loading

`createRouter` is called with `context: { queryClient }`, and the root route is
typed with `createRootRouteWithContext<{ queryClient: QueryClient }>()`. This
makes `queryClient` available to any route loader via `context.queryClient`.

Route loaders with `ensureQueryData` are deliberately **not** used by default.
In a pure client-side SPA, a loader starts a fetch only microscopically earlier
than the component's `useQuery`, and a blocking loader replaces
component-owned pending/error UI with router-level
`pendingComponent`/`errorComponent`. The `queryClient` context injection keeps
loaders possible where the tradeoff changes.

## Serving path

The Hierograph server serves the built UI under `/ui/`, next to `/graphql` on
the same origin. Vite's `base` is `/ui/`, and the router's `basepath` follows
it (`import.meta.env.BASE_URL` in `main.tsx`). In development the Vite dev
server runs on port 3080 with the same base and proxies `/graphql` to the
server on port 8765.

## URL state / deep-linking

The navigationally relevant selection/view state is held in **typed search
params** (`validateSearch`), so the URL is the source of truth: Back/Forward,
shareable deep links, and URLs built from outside the app (the agent hands out
links into the UI) all restore the view.

- **Each screen owns and validates its own params** in its route. The root
  route owns only frame-level params; it doesn't know any screen's params.
- The `routing` vertical owns the shared codec (`searchCodec.ts`), wired into
  the router as custom `parseSearch`/`stringifySearch`. By convention, a param
  ending in **`_ids`** is a comma-separated id list (`subject_ids=42,43`, not
  TanStack's JSON arrays — readable, hand-buildable); a param referencing a
  single node ends in `_id`. Enum params go through `parseEnum`.
- Unknown or invalid values are silently dropped, so a stale or hand-built URL
  never crashes validation.
- **Node ids are stable**: an id names the same node across reloads of the
  graph, so links use ids directly.
- **Names:** a part of the screen is a prefix (`hierarchy_`; the dependency
  trees `used_by_`, `selection_`, `uses_`; `dependency_` for the dependency
  pane as a whole); a param holding one value is singular
  (`dependency_direction`); the nodes picked in a tree are its `_pick_ids`.
  One spelling per param, no abbreviations: the ids make up most of a link,
  and the agent reads the links the user pastes. Old names aren't kept as
  aliases, except `selected_id`, read as `selected_ids`, and the singular
  picks of #78 (`used_by_pick_id`, …), read as their `_pick_ids`.
- **A contract with the agent** (#78): the start screen's `view`,
  `selected_ids`, `selected_cycle_ids`, `used_by_pick_ids`,
  `selection_pick_ids`, `uses_pick_ids`, `dependency_direction` and
  `dependency_kinds` are what the agent's link tool writes and its skill
  reads. Renaming one breaks the links agents handed out; the other params
  are the UI's own state.
- **A link opens the trees by itself** (#78): with a selection or a pick but
  no open rows for them, the start screen opens the hierarchy down to the
  selection, a dependency tree down to its pick and the pick down to the
  types behind the dependency, and writes them into the URL (`replace`), so a
  reload or a copied link keeps what was shown. With open rows in the URL, it
  uses them. This is the one URL→navigate effect, once per link; the
  structure screen opens its tree by its own rule, with the map.

- **The agent can show a link in the open UI** (#78): every tab subscribes
  to the server's `/ui-events` (Server-Sent Events, started in `main.tsx`, so
  the tests open no stream) and loads each link the server sends as a new
  page: Back returns to what was shown, and the link opens the trees as any
  other. Only links inside the UI are followed (`linkTarget`). The dev server
  proxies `/ui-events` with `/graphql`.

Consumers derive state directly from `useSearch` and write only via `navigate`
(no mirror `useState`, no URL→state→navigate effect). A change is one of two
classes (`frame/history.ts`). Navigation state, what the page shows, is a step:
`historyStep(label)` pushes a history entry with its label in `history.state`
(`Select hierograph-server`, `Pick hierograph-graphstore in Uses`, `Ignore
External Types in Uses`, `Kinds: 12 of 16`, `Focus KindFilter → KindAliases`,
`Direction: outgoing only`, `Clear selection`, a hierarchy view, a screen from
the header). It covers `view`, `selected_ids`, the picks, the marks, the kind
filter, the Focus and `dependency_direction`. View state, how it is laid out,
replaces the entry (`VIEW_STATE`): the hierarchy's, the trees' and the map's
open rows, the list's tab, grouping, sort and open groups, the status panel,
the hierarchy's collapse; so does what the page writes on its own
(normalizing the kinds and marks, a link's first opening, the map following
the tree's selection). The History API can't list the entries: the labels
live in `sessionStorage` by the router's index of the entry (`__TSR_index`),
each with the entry's key, so a page opened anew in the tab drops labels
that describe another history; an entry without one reads `Earlier step`.
Undo and Redo leave the hierarchy's open rows as they are
(`useKeepHierarchyExpansion`, start screen): the entry stepped to gets them,
replacing it; the trees' open rows and the list's groups come from the
entry. No step drops state silently (WP2): a side
effect the user didn't name goes to the frame's notice (`frame/notice.tsx`,
`useNotify`): a card with the full text at what caused it (`anchor`,
the row clicked: a popover below it, or above with no room, that follows
it as the pane scrolls), else over the top of the Dependencies pane's body
(`NoticeLine`; over the trees, so nothing moves); one `aria-live="polite"`
region announces it either way. It goes gone after 6 s (a bar along its foot counts
down; the pointer over it holds it), with the next step or its ×, with an Undo
(Back): a row ⌘-clicked into the hierarchy's selection that takes the place
of a row above or below it says `lib left the selection` and why (`It contains order: a node and one
inside it can't be selected together.`), and the row's
menu says so first, `Select instead of lib`. Picks in Used by and Uses
coexist. The list's tab changes on its own only with a one-sided view (its
side's tab) or a pick in a side tree; both directions again show the tab
shown before. The arrows between the trees end their tooltips with `(leaves
Auto)` while the view is automatic. Display preferences that aren't
navigation state stay in localStorage.

## Public-API Rule

Verticals (`frame`, `start`, `structure`, `routing`) are entered only through their
**declared public files** — the explicit per-vertical allow-lists in
`eslint.config.js` (`boundaries/dependencies`). Cross-vertical imports use
direct paths (`@/<vertical>/<File>`); there are no re-export barrel `index.ts`
files.

| Vertical    | Public files                                                                                                                                                                                                                                                        |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `frame`     | `AppFrame.tsx`, `GraphScope.tsx`, `history.ts` (`historyStep`, `VIEW_STATE`: a navigation step or a change of view state), `notice.tsx` (`useNotify`, `NoticeLine`: what a step also did), `screens.ts`, `ServerStatus.tsx` (its `status` tabs, for the root route) |
| `start`     | `StartPage.tsx`                                                                                                                                                                                                                                                     |
| `structure` | `StructurePage.tsx`                                                                                                                                                                                                                                                 |
| `routing`   | `searchCodec.ts`, `uiEvents.ts`                                                                                                                                                                                                                                     |

The platform layers (`design-system`, `graphql`, `testing`) expose their files
directly (shadcn convention / generated client).

## Tooling

These rules are enforced by ESLint (`eslint-plugin-boundaries`) and by
`dependency-cruiser` (cycle backstop) — see `eslint.config.js` and
`.dependency-cruiser.cjs`.

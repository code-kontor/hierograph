# Search in the trees (#104)

Status: **implemented** for the hierarchy tree and the three dependency trees.
Date: 2027-01-01. Base: branch `104-tree-search` (commit `468db652`).

Settled while implementing the hierarchy:

- `matchTree` also searches the members themselves, as its top rows: the
  hierarchy's modules are the members of `rootNode.children`.
- The hierarchy asks `rootNode.children(compact: true).matchTree(text)`.
- Enter before the result is there goes to the best hit of what was typed.

Settled while implementing the dependency trees:

- They are searched on the server (§4, S), by one field for all three trees,
  `NodeSet.matchDependencyTree` (§6.3), not by one on `FilteredDependencies`:
  the _Selection_ tree with both directions is the union of two sets, and its
  total and its first 100 hits can't be put together from two answers.
- Enter, or a click in the window, picks the row (O1), as it selects one in
  the hierarchy: alone, with one history entry (`Pick <name> in Used by`). A row
  that is the tree's only pick stays picked.
- A click on a row focuses it, so ⌘K then searches its tree; a focused row
  toggles its pick with Enter or Space, as a click does.
- ⌘K in a tree in edit mode goes to that mode's own field.
- In a low pane the window is up to 280 px high, over the pane below.
- Another selection, or a direction that hides the column, closes the search
  and forgets its term.

This spec covers the search of the hierarchy tree and a new search in each of
the three dependency trees (_Used by_, _Selection_, _Uses_).

Decided in review:

- The tree that is searched is never narrowed or changed by typing.
- The hits are shown in a floating window as a **narrowed tree**: the matching
  rows with their ancestors.

Still open: the points O2 to O4 in §10.

## 1. Current state

### 1.1 Hierarchy: the find (`NodeFind`, branch `104-tree-search`)

The search button, ⌘K / Ctrl+K or `/` opens a field in the pane's title bar.
150 ms after the last keystroke, from 2 characters on, it asks
`findNodes(name, limit: 20)` and shows the hits in a flat list that floats over
the tree. ↑ ↓ move, Enter selects the hit's `displayNode` and opens the tree
down to it, Esc closes.

### 1.2 Dependency trees: the search of edit mode

A tree has a search field only in edit mode (the eye button, `/`), where rows
carry checkboxes for ignoring. The term goes to the server as
`DependencyFilter.sourceText` / `targetText`; the levels are refetched narrowed,
the client marks the match (`nodeMatches`) and opens up to 25 rows on its own
(`AUTO_EXPAND_BUDGET`). Outside edit mode a dependency tree cannot be searched.

### 1.3 What the server offers today

| Field                                                       | What it does                                                                                                              | Used by               |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| `HierarchicalGraph.findNodes(name, kinds, limit)`           | ranked name search over the whole graph, top `limit`, no total                                                            | the find              |
| `NodeSet.matchingDescendantIds(text, includePredecessors)`  | ids of matching display rows below a node set, in tree order, optionally with their display ancestors; no limit, no total | nothing in the web UI |
| `DependencyFilter.sourceText` / `targetText`                | narrows a dependency set to ends that match or lie under a match                                                          | edit mode             |
| `FilteredDependencies.nodes(nodeType, includePredecessors)` | every source or target of a dependency set, with ancestors                                                                | not for search        |

`findNodes` matches on name and qualified name (`NodeSearch`); the other two
match on `displayText` and, for packages and types, `text`
(`NodeTextMatcher`). These are two matching rules.

## 2. Defects (observed in the running UI, 1500 px wide, hierarchy pane 362 px)

Term `graph` and term `NodeSearch` in the find:

| #   | Defect                                                                                                                                                                                                                                                          | Cause                                                                                                    |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| D1  | Name and module text overlap: `NodeSearch$RankedNode` runs into `io.hierograph.server.graphservice`; both are unreadable.                                                                                                                                       | The name's last segment is `shrink-0`, the module is `shrink-0` too; neither gives way, so they overlap. |
| D2  | The qualifier is cut to `i…`, `io.…`, `io.hi…`; eight rows read `… graphstore` and differ only in the module name at the right end of the row.                                                                                                                  | One line has to hold qualified name and module in 362 px.                                                |
| D3  | The match is not marked in many rows (`io.… graphstore`: the term is in the row, no highlight).                                                                                                                                                                 | Only the first occurrence is marked, and it lies in the part the ellipsis hides (`hierograph`).          |
| D4  | External packages come first (`org.eclipse.aether.graph`, `graphql`), workspace code after them; main and test modules are mixed.                                                                                                                               | Ranking is by match quality and name length only.                                                        |
| D5  | The list ends at 20 hits without saying so.                                                                                                                                                                                                                     | `findNodes` returns no total.                                                                            |
| D6  | After Enter it is not clear what was found: the list is gone, the tree shows one selected row, in the test at the very bottom edge of the pane; for a folded package the selected row is not the hit but the row that stands for it, with nothing marked in it. | The jump selects `displayNode`, scrolls with `block: "nearest"`, and the term is dropped.                |

## 3. The design in short

```
 HIERARCHY   [ graphserv              7 matches  x ]
 +------------------------------------------------+
 | io.hierograph.server.graphservice              |
 |   io.hierograph.server.[graphserv]ice          |
 |       HierarchicalGraphService                 |
 |     ( [GraphServ]iceConfiguration )            |  <- current hit
 | io.hierograph.server.graphservice (test)       |
 |   io.hierograph.server.[graphserv]ice          |
 |       [GraphServ]iceTest                       |
 +------------------------------------------------+
 > io.hierograph.server.views          (the tree, unchanged, underneath)
```

- The window holds a tree of its own: every matching row and the ancestors it
  needs, all open, in tree order. The location of a hit is the tree above it,
  not a second text in its row (D1, D2).
- The searched tree does not change while the user types. Choosing a hit is a
  jump into it (§5.5).
- The same window serves all four trees; in a dependency tree it holds only
  rows of that tree (§4).

Considered and dropped: narrowing the tree itself (the whole tree must stay
visible), marking matches in the tree itself with counts on closed rows (more
state in the tree, and no overview of all hits), and repairing the flat list
(needs two lines per hit and still shows no structure).

## 4. Where a dependency tree is searched (decided: S)

A dependency tree shows an already narrowed set: the nodes that take part in
the dependencies of the selection, after picks, kind filter, ignored nodes and
direction. A search must find only rows of that set.

Measured on this repository (selection _External Types_, the largest incoming
set: 3,729 dependencies): 755 source rows including ancestors; all rows of both
sides with `id`, `text`, `type`, `displayText` are 177 KB uncompressed and take
39 ms; a `findNodes` call takes 15 ms. This graph is small.

|                                | S. Server answers per term (recommended)                                                 | C. Client filters a loaded set                                                                                                                                                                            |
| ------------------------------ | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| How                            | New field on `FilteredDependencies` returns the result tree of one side for a term (§6). | Once per dependency set and side, load every row (`nodes(nodeType, includePredecessors: true)`), match and build the result tree in the browser.                                                          |
| Per keystroke                  | One request after the debounce, a few KB.                                                | No request.                                                                                                                                                                                               |
| Cost that grows with the graph | None on the client; the server scans the set's nodes.                                    | Payload and memory: all rows of both sides, loaded again whenever a pick, a kind or an ignored node changes the set. A selection near the root of a workspace with 50,000 types is several MB per change. |
| Folded packages                | The server computes the fold and returns display rows.                                   | `nodes()` returns real ancestors, not display rows; the client must rebuild the fold or a new field must deliver it.                                                                                      |
| Matching rule                  | One (`NodeTextMatcher`), shared with the hierarchy.                                      | A second copy in TypeScript that must stay equal (today's `nodeMatches` already is one, for marking).                                                                                                     |
| Hierarchy tree                 | Same mechanism (`NodeSet`).                                                              | Not possible: the whole graph is not on the client. Two mechanisms.                                                                                                                                       |
| Schema change                  | Yes, small (§6).                                                                         | None.                                                                                                                                                                                                     |

Recommendation: **S**. The client only draws what the server returns and marks
the term in the labels. A client-side fast path for small sets could be added
later without changing the behaviour.

If C is chosen, §6.3 falls away and a size guard is needed (above N rows the
search is refused or falls back to S), which is why C alone is not
recommended.

## 5. Behaviour (all four trees)

### 5.1 Where the field is

- **Hierarchy:** as today, the search button in the pane's toolbar; the field
  takes the title's place while open.
- **Dependency trees:** a magnifier button in each column heading, before the
  ignore button, shown under the same rule (on hover or focus of the column,
  always on touch). The field takes the heading's place while open.
- The _Selection_ tree gets the search too. It usually has few rows, but a
  selection of several modules does not.
- Edit mode keeps its own field and behaviour as they are (it narrows the tree
  to tick rows); the magnifier is not shown while a column is in edit mode.
  Only its label marking moves to the shared component of §5.4.
- One search is open at a time; opening another closes the first.

### 5.2 Matching

- Case-insensitive substring, on the row's label (`displayText`) and, for a
  package or a type, on its qualified name. A module's coordinate is not
  matched. This is `NodeTextMatcher` as it is.
- Rows are the display rows of the tree (folded packages are one row), down to
  types. Members are not searched.
- In a hierarchy view, group rows match by their name.
- The search starts at 2 characters, 150 ms after the last keystroke. Leading
  and trailing blanks are ignored; at most 100 characters.
- A dependency tree is searched as it is shown: under its picks, kinds, ignored
  nodes and direction.

### 5.3 The window

- It opens below the field as soon as a result or "no match" is there, and
  floats over the tree. Width: the pane's or column's, at least 360 px (it may
  reach over the neighbour). Height: its content, at most 60 % of the pane (or
  280 px in a low one) and at most 480 px; it scrolls beyond that, so part of the tree stays visible
  below it.
- It shows the matching rows and their display ancestors as a tree: indented,
  with the rows' icons, everything open, no expand toggles. Rows are in the
  order of the searched tree (so External Types come last, D4).
- An ancestor that does not match itself is drawn subdued. Hits that share
  ancestors share those rows.
- At most 100 hits are shown. The field's right end shows the total
  (`7 matches`); above 100 the window ends with
  `The first 100 of 1,240 matches. Type more to narrow.` (D5).
- While a request runs, the previous result stays and the total is subdued.
- No match: `No row of Used by contains "xyz".` In a dependency tree a link
  follows, `Search the hierarchy`, which opens the hierarchy's search with the
  same term (a node can exist without taking part in these dependencies).
- A failed request shows the error line in the window; the term stays.

### 5.4 How a row is drawn (fixes D1 to D3)

The same rules for the window's rows and for any tree row that marks a term
(edit mode, §5.5).

- A row shows one label. No second text shares its line.
- **Every** occurrence of the term in the label is marked (`bg-match-bg`), not
  only the first.
- A label that does not fit is shortened so that the first marked occurrence
  stays visible: the ellipsis goes to the side away from the match, or to both
  sides (`…graphstore.jvm…`). Below the width of the match plus three
  characters on each side, the window scrolls horizontally instead.
- When a row matches only by its qualified name (the term is not in its label,
  for example `server.graph` against the type `GraphService`), the matching
  part of the qualified name follows the label, subdued and marked, and is the
  part that gives way when narrow. It never overlaps the label.
- The row's tooltip is the full qualified name.
- The mark meets a contrast of 4.5:1 against its text in both themes; the
  current hit is told apart by more than colour (its fill and an outline).

### 5.5 Moving and jumping (fixes D6)

- One hit is current. When a result arrives it is the **best** one, not the
  first in tree order: a row whose label equals the term, else one whose label
  starts with it, else the first hit. So typing a type's name and pressing
  Enter reaches that type.
- ↓ and ↑ in the field move the current hit over the hits, skipping ancestor
  rows, wrapping; the focus stays in the field (`aria-activedescendant`) and
  the window scrolls the current hit into view.
- **Enter**, or a click on a row of the window (a hit or an ancestor), jumps to
  that row in the searched tree and closes the window:
  - the tree opens down to the row and scrolls it to the middle of the pane;
  - in the hierarchy the row is selected, as a jump with a history entry
    (`Select <name>`);
  - in a dependency tree the row is picked, alone, as a click picks it, with a
    history entry (`Pick <name> in Used by`), and takes the keyboard focus;
  - the term stays marked in that row's label until the selection or focus
    moves on, so the found row is recognisable, also a folded package row that
    stands for the hit.
- **Esc** clears a non-empty field; in an empty field it closes the search and
  returns the focus to where it was. Esc in the field never clears the
  selection or a pick.
- Reopening the search of a tree brings back its last term, selected, with its
  window; typing replaces it. The term is forgotten when the screen is left.

### 5.6 Keys

| Key         | Where                  | Action                                                                                                                      |
| ----------- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| ⌘K / Ctrl+K | anywhere on the screen | open the search of the tree that has the focus; the hierarchy's when none has (expanding a hierarchy collapsed to its rail) |
| `/`         | hierarchy tree         | open its search (as today)                                                                                                  |
| ↓ ↑         | field                  | next, previous hit                                                                                                          |
| Enter       | field                  | jump to the current hit                                                                                                     |
| Esc         | field                  | clear, then close                                                                                                           |

`/` in a dependency tree stays its edit mode, as today. ⌘F / Ctrl+F stays the
browser's.

### 5.7 Not in the URL

The term and the window are the tree's own state. A jump writes what a click
on the row would write (selection, open rows). A link never carries a search.

### 5.8 Accessibility

- The field is a `combobox` with `aria-controls` on the window and
  `aria-activedescendant` on the current hit; the window is a `tree` whose hit
  rows are the options that can be chosen.
- The total is announced politely when a result arrives (`7 matches`,
  `No matches`), not on every step.
- The magnifier buttons are tab stops with the tree named in their label
  (`Search in Used by`).

## 6. Server

### 6.1 The result tree

```graphql
"The rows a search in a tree found, with the ancestors needed to draw them as a tree."
type MatchTree {
  "The number of matching rows, also beyond `limit`."
  total: Int!
  "The rows to draw, in tree order (pre-order): the first `limit` matches and their display ancestors, each once."
  rows: [MatchRow!]!
  "The best match among `rows` (label equals the text, else starts with it, else the first); `null` without matches."
  bestId: ID
}

type MatchRow {
  node: Node!
  "The row above it in the result; `null` for a top row."
  parentId: ID
  "Whether the row matches itself (else it is only an ancestor of a match)."
  matches: Boolean!
}
```

### 6.2 Hierarchy and view trees: `NodeSet`

```graphql
type NodeSet {
  """
  The display rows below the members that match `text` (as `matchingDescendantIds`
  finds them), at most `limit` (1..200, default 100) in tree order, as a tree.
  """
  matchTree(text: String!, limit: Int = 100): MatchTree!
}
```

The hierarchy asks `rootNode.children.matchTree(text)`.
`matchingDescendantIds` stays as it is.

### 6.3 Dependency trees: `NodeSet`

```graphql
type NodeSet {
  """
  `matchTree` for a tree built from the members' dependencies: only nodes whose
  subtree holds an end, on the side `ends` names, of a dependency in one of the
  sets of `directions`, each narrowed by its filter.
  """
  matchDependencyTree(
    text: String!
    ends: DependencyEnds! # OWN or OTHER
    directions: [DependencyDirection!]! # INCOMING, OUTGOING
    incomingFilter: DependencyFilter
    outgoingFilter: DependencyFilter
    limit: Int = 100
  ): MatchTree!
}
```

| Tree        | `ends`  | `directions`            | Top rows            |
| ----------- | ------- | ----------------------- | ------------------- |
| _Used by_   | `OTHER` | `INCOMING`              | the root's children |
| _Selection_ | `OWN`   | the ones shown, or both | the selected nodes  |
| _Uses_      | `OTHER` | `OUTGOING`              | the root's children |

Every row below the top is a row of `filteredChildrenWithCounts` of one of the
sets, so the jump can open the tree down to it from the result alone. Picks
don't narrow the search: they fade rows of the other trees and hide none.

### 6.4 Unchanged

- `findNodes` stays for the MCP tool and for agents; the web UI no longer uses
  it.
- `DependencyFilter.sourceText` / `targetText` stay for edit mode.
- The field answers within the paginated-response budget of #16 at the default
  limit; covered by a test with the large fixture.

## 7. Client

| Piece             | Where                                                                                                                  | Notes                                                                                                                                |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `TreeSearch`      | `design-system/graph/`                                                                                                 | field, total, window with the result tree, keys of §5.5; takes the rows and the callbacks, knows no query. Replaces `NodeFind`       |
| `MarkedLabel`     | `design-system/graph/MarkedText.tsx`                                                                                   | all occurrences, match-aware shortening (§5.4); replaces `MarkedText` + `QualifiedName` in the window and in edit mode's rows        |
| result-tree logic | `design-system/graph/`, a `.ts` file                                                                                   | depth per row from `parentId`, stepping over hits, the best hit; unit tests                                                          |
| queries           | `hierarchy/queries.ts`, `start/queries.ts`                                                                             | one `queryOptions` per tree, keyed by scope, dependency set and term, `placeholderData: keepPreviousData`, enabled from 2 characters |
| jump              | `HierarchyTree.tsx` (`selectFound`, exists), `DependencyTrees.tsx` (new: open the path from the result, focus the row) |                                                                                                                                      |
| removed           | `hierarchy/NodeFind.tsx`, the `FindNodes` document and fixture                                                         |                                                                                                                                      |

No new edge between verticals: both screens already import from
`design-system`. `docs/architecture.md` and `docs/design-system.md` are updated
in the same change (the find's paragraph, the key table).

## 8. Acceptance criteria

1. In a hierarchy pane 280 px wide, with the term `graph`, no two texts in the
   window overlap and every hit row shows at least one marked occurrence
   (browser test with a screenshot baseline, both themes).
2. A row whose label is cut shows the match, not an ellipsis in its place.
3. Typing changes nothing in the searched tree: no row is hidden, opened,
   closed or marked, and no tree level is refetched (asserted on the MSW
   request log).
4. The window shows each shared ancestor once; ↓ moves from hit to hit and
   skips ancestor rows; ↓ from the last hit goes to the first.
5. With the term `NodeSearch`, the current hit is the type `NodeSearch`, not
   the first row in tree order.
6. Enter in the hierarchy's search selects the hit, adds one history entry,
   closes the window, and the row is in the middle of the pane with the term
   marked in it.
7. A hit inside a folded package row jumps to that row and marks the matching
   part of its label.
8. _Used by_ under the term `contr` finds only rows of the current dependency
   set; a type that exists in the graph but does not use the selection is not
   found, and the window offers `Search the hierarchy`.
9. Enter in a dependency tree's search opens the tree down to the hit, picks it
   and focuses its row, in one history entry; a hit that is the only pick stays
   picked.
10. A term with more than 100 hits shows the limit line and the total.
11. Esc in a non-empty field clears it and leaves selection and picks as they
    are; a second Esc closes the search and returns the focus.
12. ⌘K opens the search of the dependency tree that has the focus, and the
    hierarchy's when no tree has it.
13. Server: `matchTree` returns rows in the order of the tree's levels for the
    same arguments, each ancestor once, respects `limit`, reports the full
    `total`, and names the best match (Kotlin tests next to
    `DependencyFiltersTest`).

## 9. Work packages

1. **Server:** `MatchTree`, `NodeSet.matchTree`,
   `FilteredDependencies.matchTree` / `DependencySet.matchTree`, tests, GraphQL
   spec (`hierograph-graphql.md`).
2. **Shared client pieces:** `MarkedLabel`, `TreeSearch`, the result-tree
   logic, with unit tests and a browser test of the component on fixed rows.
3. **Hierarchy:** replace `NodeFind`; fixtures re-recorded; criteria 1 to 7, 11.
4. **Dependency trees:** the search in all three columns and the jump;
   criteria 8 to 10, 12.
5. **Docs:** `architecture.md`, `design-system.md`, the gestures help of each
   pane.

1 and 2 are independent; 3 and 4 need both.

## 10. Open points for review

- **O1 Enter in a dependency tree.** Decided: it picks the row, as Enter selects
  in the hierarchy. (First built as "go to the row, do not pick".)
- **O2 Kind restriction.** Issue #104 mentions limiting the search to kinds
  (types, packages, modules). Not specified; the first version searches all
  rows.
- **O3 Limit of 100 hits.** A guess for what is still readable as a tree; to be
  checked on a large graph.
- **O4 Edit mode.** Left as it is, with its own narrowing field. It could move
  to the same window later (a hit would then be ticked from the window).
- **O5 Structure map and Explorer.** Both show the hierarchy tree through
  `HierarchyLayout` and get its search as it is; the Explorer's own panes are
  not covered.

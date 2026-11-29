# Hierograph Dependency Filters — Implementation Specification

**Dependency filters** let a user of the Hierograph web UI narrow the
Dependencies page to the dependencies of interest: by **kind** (calls,
extends, …), by **name** in each of the three dependency trees, and by
**hiding** nodes that are noise. This document specifies the behaviour, the
user interface, the page state, the server contract and the work packages.

It is written for the agent that implements the feature. It describes the
target behaviour completely; where it names existing code it relies on facts
observed in the running application (§2), not on the source.

---

## Contents

1. [Purpose](#1-purpose)
2. [Basis](#2-basis)
3. [Concepts](#3-concepts)
4. [Filter semantics](#4-filter-semantics)
5. [Worked example](#5-worked-example)
6. [User interface](#6-user-interface)
7. [Page state and URL](#7-page-state-and-url)
8. [Server contract](#8-server-contract)
9. [Client implementation](#9-client-implementation)
10. [Accessibility and keyboard](#10-accessibility-and-keyboard)
11. [Work packages](#11-work-packages)
12. [Acceptance tests](#12-acceptance-tests)
13. [Decisions taken](#13-decisions-taken)
14. [Boundaries](#14-boundaries)
- [Appendix A: Mock-ups](#appendix-a-mock-ups)
- [Appendix B: Baseline of the running application](#appendix-b-baseline-of-the-running-application)

---

## 1. Purpose

The Dependencies page shows, for a selection in the hierarchy, what uses it
(`Used by`), what it contains (`Selection`) and what it uses (`Uses`), with a
list of the type-to-type dependencies below. On a real code base two things
get in the way of reading it:

- **Noise.** The JDK, the Kotlin standard library and annotations dominate
  the `Uses` side and the list.
- **Size.** A tree with hundreds of nodes offers no way to go to the ones the
  user has in mind.

Dependency filters address both. They follow three design goals.

**Zero pixels when inactive.** A page without filters looks exactly as it
does without this feature, except for one icon button in the panel header.
Controls appear on hover, on focus or on demand.

**One model.** A filter constrains the dependency set, exactly as a pick
does. Trees, counts, arcs and list are computed from the same filtered set,
so every number on the page agrees with every other.

**Every active filter is visible.** An active filter shows as a chip next to
the dependency count and as a state on the control that set it. A count of
zero always names the filter that caused it.

---

## 2. Basis

The facts about existing behaviour in this document were read from a running
instance, not from the source code.

| Aspect | Value |
|--------|-------|
| Version | `0.4.0-SNAPSHOT`, inspected on 2026-11-29 |
| Graph | the `io.hierograph` workspace itself, default view |
| Sources | GraphQL introspection of `/graphql`, the requests the page sends, the DOM, the production bundle |
| Not inspected | the source code of UI and server |

Before changing anything, locate each named query, component and parameter
in the source and confirm it. Where the code suggests a better place or name
for something, keep the semantics of this document and follow the code's
conventions. Appendix B lists the observed facts in full.

---

## 3. Concepts

**Selection.** The nodes chosen in the hierarchy tree (`selected_ids`). One
or several.

**Dependency.** A relation from one type to another. It has a **weight**, the
number of references, and a list of **kinds**, each with a count. The weight
equals the sum of the kind counts. A dependency `Invoice → Money` with
`calls 4, has_type 1` has weight 5.

**Kind.** How one type refers to another: `calls`, `extends`, `has_type` and
so on. Kind ids are lower-case with underscores; the UI shows them with
spaces.

**Incoming set, outgoing set.** The dependencies whose target, respectively
source, lies in the selection and whose other end lies outside it.

**Side.** Each tree shows one side of a set.

| Tree | Side of the incoming set | Side of the outgoing set |
|------|--------------------------|--------------------------|
| `Used by` | source | — |
| `Selection` | target | source |
| `Uses` | — | target |

**Endpoint.** The type node at one end of a dependency. Trees end at types.

**Pick.** A node clicked in one of the three trees. It restricts the list to
dependencies with an endpoint below that node. Picks exist already and stay
as they are.

**Filter.** One of the three constraints this document adds: the **kind
filter**, a **text filter** per tree and the **hidden nodes** per tree.

**Filtered set.** The incoming or outgoing set after picks and filters.

---

## 4. Filter semantics

### 4.1 Kind filter

The kind filter is a non-empty set `K` of kind ids.

- A dependency passes when at least one of its kinds is in `K`.
- Its **filtered references** are the sum of the counts of its kinds in `K`.
- Every aggregate uses filtered references: the count line, the counts in
  the trees, the arcs in the hierarchy and the `References` column.
- `K` containing every kind is the inactive state.

**Why filtered references.** Without them a dependency with `calls 1,
annotated_by 9` would show 10 references under a filter for `calls`, and the
numbers would stop adding up.

### 4.2 Text filter

A text filter is a search term for one tree. The term is trimmed; an empty
term is the inactive state. Matching is a case-insensitive substring test.

- A **node matches** when the term occurs in its display text, or, for a
  package or a type, in its fully qualified name (`text`).
- An **endpoint passes** when it matches or one of its predecessors below
  the hierarchy root matches.

A matching module or package therefore passes all types below it. Because
the fully qualified name of a type contains the names of its packages, the
rule is equivalent to: the term occurs in the endpoint's fully qualified
name or in the display text of one of its predecessors.

**Why not the module's `text`.** For a module `text` holds the Maven
coordinates including the version. Matching it would make a term such as
`0.4` match every module.

### 4.3 Hidden nodes

Hidden nodes are a set of node ids for one tree.

- An **endpoint is hidden** when it or one of its predecessors is in the set.
- A dependency whose endpoint on that side is hidden leaves the filtered set.
- A root of the `Selection` tree cannot be hidden.

Hidden nodes are page state. They are unrelated to the excluded nodes of a
hierarchy view.

### 4.4 Combination

A dependency belongs to a filtered set when it passes the kind filter, the
picks, and the text filter and the hidden nodes of both of its sides.

| Constraint | Incoming set | Outgoing set |
|------------|--------------|--------------|
| Kind filter | applies | applies |
| `Used by` text and hidden nodes | source side | — |
| `Selection` text and hidden nodes | target side | source side |
| `Uses` text and hidden nodes | — | target side |

### 4.5 Kind counts

The kind popover shows a number next to each kind: the references of that
kind in the sets on display, computed with every constraint except the kind
filter itself. This is the usual behaviour of a facet: the number tells what
ticking the box would add.

With the direction set to `Both` the number is the sum over the incoming and
the outgoing set. With `Incoming` or `Outgoing` it covers that set only.

### 4.6 The Selection tree

The `Selection` tree shows the content of the selection as in the hierarchy,
whether or not a node has dependencies. Under filters:

- A hidden node and its subtree are not shown.
- With a text filter the tree shows each matching node, its predecessors up
  to the root of the tree, and the whole subtree of a matching node.
- The kind filter does not change which nodes the tree shows.

### 4.7 The hierarchy

- The hierarchy tree, its content and its order never change with a filter.
- The arcs of the selection follow the **kind filter only**: an arc is drawn
  when filtered references exist between the two rows.
- Text filters and hidden nodes do not affect the arcs. The arcs relate the
  selection to hierarchy rows; the two tree-local filters narrow the panel.

### 4.8 Picks and filters

Picks and filters are independent constraints.

- Hiding a node that is a pick, or contains one, drops that pick.
- A text filter never drops a pick. When pick and filter exclude each other,
  the filtered set is empty and the empty state says so (§6.8).

### 4.9 What filters leave alone

| Not affected | Reason |
|--------------|--------|
| `Dependency.weight` and `Dependency.kinds` | They are facts of the graph. Only aggregates are filtered. |
| The `Structure` page | Out of scope (§14). |
| The hierarchy view | A view groups and excludes nodes for everyone; a filter is one user's page state. |

---

## 5. Worked example

Module `billing-core` (`com.example:billing-core:1.4.0`) contains the packages
`com.example.billing` and `com.example.money`. The selection is the package
`com.example.billing` with the types `Invoice`, `Invoice$Line` and `Ledger`.
Its outgoing set:

| # | Source | Target | Kinds | Weight |
|---|--------|--------|-------|--------|
| D1 | `Invoice` | `com.example.money.Money` | `calls 4, has_type 1, parameter_type 2` | 7 |
| D2 | `Invoice` | `java.math.BigDecimal` | `calls 3, returns 1` | 4 |
| D3 | `Invoice$Line` | `com.example.money.Money` | `has_type 1, instantiates 1` | 2 |
| D4 | `Ledger` | `org.slf4j.Logger` | `calls 5, has_type 1` | 6 |
| D5 | `Ledger` | `com.example.money.Money` | `parameter_type 1` | 1 |

The filters are applied one after the other.

| Step | Filter added | Dependencies kept (filtered references) | Dependencies | References |
|------|--------------|------------------------------------------|--------------|------------|
| S0 | none | D1 (7), D2 (4), D3 (2), D4 (6), D5 (1) | 5 | 20 |
| S1 | kinds `calls`, `instantiates` | D1 (4), D2 (3), D3 (1), D4 (5) | 4 | 13 |
| S2 | `Selection` text `invoice` | D1 (4), D2 (3), D3 (1) | 3 | 8 |
| S3 | `java` hidden in `Uses` | D1 (4), D3 (1) | 2 | 5 |

The top-level rows of the `Uses` tree, as dependencies / references:

| Step | `billing-core` | `External Types` |
|------|----------------|------------------|
| S0 | 3 / 10 | 2 / 10 |
| S1 | 2 / 5 | 2 / 8 |
| S2 | 2 / 5 | 1 / 3 |
| S3 | 2 / 5 | not shown |

At S3 the kind popover shows the kind counts of D1 and D3, the dependencies
that pass every constraint except the kind filter: `calls 4`, `has_type 2`,
`instantiates 1`, `parameter_type 2`. Their sum, 9, is the weight of D1 plus
the weight of D3.

At S3 the list shows two rows. The `Kind` cell of D1 reads `calls 4`, its
`References` cell reads 4.

---

## 6. User interface

The mock-ups are in Appendix A and in the folder `mockups/`. Numbers and some
names in the mock-ups are illustrative. The existing design tokens (`--hg-*`)
and components (popover, context menu, chip, icon button) are used
throughout; one token is added (§6.9).

### 6.1 Where things go

```
┌──────────────────────────────────────────────────────────────────────────┐
│ DEPENDENCIES OF <selection>  ×                      [▽ kinds] [→|→] (?)  │
├──────────────────────────────────────────────────────────────────────────┤
│ Used by            [▽]   → Selection        [▽]   → Uses    [2 hidden]   │
│ ┌ filter field ┐                                                         │
│ tree                     tree                     tree                   │
├──────────────────────────────────────────────────────────────────────────┤
│ Incoming | Outgoing                                                      │
│ 38 dependencies · 96 references  [pick ×] [Kind: … ×] [Uses: … ×] Clear  │
│ Source            Target             Kind                 References     │
└──────────────────────────────────────────────────────────────────────────┘
```

| Element | Place | Visible |
|---------|-------|---------|
| Kind button | panel header, left of the `Directions` group | always |
| Tree filter button `▽` | right end of a column heading | on hover or focus of the column |
| Tree filter field | between column heading and tree | while open or non-empty |
| Hidden button | right end of a column heading | while the tree has hidden nodes |
| Filter chips, `Clear filters` | chip row of the list | while a filter is active |

![The Dependencies page with a kind filter, a text filter and a hidden node](./mockups/01-filters-active.png)

### 6.2 Kind button

| State | Appearance | Accessible name |
|-------|------------|-----------------|
| Inactive | icon button, 24 × 24 px, funnel icon, styled like the neighbouring icon buttons | `Dependency kinds: all` |
| Active | pill with funnel icon and the text `n of m`, background `--hg-state-selected-bg`, text `--hg-state-selected-fg` | `Dependency kinds: n of m selected` |

`n` is the number of kinds in the filter, `m` the number of kinds the
popover lists. The button has `aria-haspopup="dialog"` and `aria-expanded`.
A click toggles the popover.

### 6.3 Kind popover

![The kind popover](mockups/02-kind-popover.png)

```
┌ Dependency kinds ───────── Reset ┐
│ (All) (Inheritance) (Usage)      │
│ (Signatures) (No annotations)    │
│ ──────────────────────────────── │
│ Inheritance                      │
│ [ ] extends                    6 │
│ [ ] implements                 9 │
│ Usage                            │
│ [x] calls                    212 │
│ [x] instantiates     only     41 │
│ …                                │
│ ──────────────────────────────── │
│ Applies to the trees, …          │
└──────────────────────────────────┘
```

**Kinds and groups.** The popover lists every kind that occurs in the graph
(`dependencyKinds`, §8), in this order. The kind ids in the table are the
ones observed (Appendix B).

| Group | Kind ids |
|-------|----------|
| Inheritance | `extends`, `implements` |
| Usage | `calls`, `instantiates`, `reads_field`, `casts`, `catches`, `class_literal` |
| Signatures | `has_type`, `parameter_type`, `returns`, `type_argument` |
| Annotations | `annotated_by`, `parameter_annotated_by`, `annotation_value` |
| Other | every kind id not named above, in alphabetical order |

The group `Other` is shown only when it has members. A kind label is the id
with underscores replaced by spaces, as in the `Kind` column.

**Presets.** Each preset is a button that sets the filter in one click.

| Preset | Sets the filter to |
|--------|--------------------|
| `All` | every kind |
| `Inheritance` | the group Inheritance |
| `Usage` | the group Usage |
| `Signatures` | the group Signatures |
| `No annotations` | every kind except the group Annotations |

A preset applies to the kinds of the graph: ids of its set that the graph
does not have are left out. A preset button is shown pressed
(`aria-pressed="true"`, background `--hg-state-selected-bg`) while the
filter equals its set. A preset whose set is empty for the graph is
disabled.

**Checkboxes.** One native checkbox per kind, with the kind count (§4.5)
right-aligned in tabular numerals. A count of 0 is drawn in `--hg-fg-subtle`.
A change applies at once; the popover stays open.

**Last kind.** The filter is never empty. The checkbox of the only selected
kind is disabled and carries the title `At least one kind stays selected`.

**Only.** On hover or focus of a row a text button `only` appears before the
count. It sets the filter to that kind alone.

**Reset.** The text button `Reset` sets the filter to every kind. It is
disabled while the filter is inactive.

**Footer.** `Applies to the trees, the hierarchy arcs and the list. Numbers
are references with the other filters applied.`

### 6.4 Tree filter

![A tree column at rest, on hover and while filtering](mockups/03-tree-column-states.png)

**Opening.** Each of the three column headings gets a filter button: 24 × 24
px, funnel icon, accessible name `Filter the Used by tree` (respectively
`Selection`, `Uses`), title `Filter the Used by tree (/)`. The button has `opacity: 0` until the column is hovered
or contains the focus; on a device without hover it is always visible. It is
not shown while the field is open. The field also opens from the context
menu (§6.5) and with the `/` key while the focus is inside the column.

**Field.** A single-line text input between heading and tree.

| Property | Value |
|----------|-------|
| Height | 28 px |
| Border | 1 px `--hg-accent`, radius 5 px |
| Leading icon | funnel, 13 px, `--hg-accent` |
| Text | monospace, 12 px |
| Placeholder | `Filter` |
| Accessible name | `Filter the Used by tree` (respectively `Selection`, `Uses`) |
| Clear button | 24 × 24 px, `×`, accessible name `Clear the Used by filter` |
| Maximum length | 100 characters |

The field receives the focus when it opens. Typing applies the filter after
a pause of 200 ms.

**Closing.** `Esc` in the field clears the filter, closes the field and
returns the focus to the filter button. The event does not reach the handler
that clears the selection. The clear button does the same. A field that
holds a term stays visible when the focus leaves it; an empty field closes
when the focus leaves it.

**Keys in the field.** `Enter` and `↓` move the focus to the first focusable
element of the tree.

**The tree while filtering.**

- The tree shows only rows that pass (§4.2, §4.6). Row counts are filtered.
- Rows that do not match themselves but contain matches are expanded
  automatically, breadth first, until 25 rows have been expanded for that
  tree. Beyond that the user expands by hand.
- Automatic expansion is not written to the `*_expanded_ids` parameters.
  When the filter is cleared the tree returns to the expansion state the
  user had set.
- In a visible label the matching part is marked with the background
  `--hg-match-bg` (§6.9). Text and weight do not change.
- A predecessor that is shown only because it contains matches is drawn in
  `--hg-fg-muted`.

### 6.5 Hiding nodes

![The context menu with Hide](mockups/04-context-menu.png)

**Context menu.** The context menu of the three dependency trees gains two
items between the existing ones.

| Order | Item | Hint | Shown in |
|-------|------|------|----------|
| 1 | `Select` (existing) | | `Selection` tree |
| 2 | `Expand all` (existing) | | all three |
| 3 | `Collapse all` (existing) | | all three |
| — | separator | | |
| 4 | `Hide` | | all three; disabled on a root of the `Selection` tree |
| 5 | `Filter this tree…` | `/` | all three |
| — | separator | | |
| 6 | `Copy` (existing) | | all three |

`Hide` adds the node to the hidden nodes of that tree. `Filter this tree…`
opens the filter field of that tree.

**Hidden button.** While a tree has hidden nodes, its heading shows a button
at the right end, before the filter button: text `1 hidden` or `n hidden`,
12 px, text `--hg-state-selected-fg`, background `--hg-inset`, height 24 px.
Accessible name: `n hidden nodes in Uses`. It opens a popover.

![The popover that lists the hidden nodes](mockups/05-hidden-popover.png)

**Hidden popover.** Title `Hidden in Uses` (respectively `Used by`,
`Selection`). One row per hidden node: its display text in monospace, its
full `text` as tooltip, and a text button `Show` that removes the node from
the hidden nodes. Below a separator the text button `Show all` empties the
set and closes the popover. Rows are ordered by display text.

A hidden node does not appear in the tree in any form.

### 6.6 Chips

The chip row of the list already shows the picks. Filter chips follow them
in this order: kind, text, hidden. Each chip is one button built like the
pick chip, with the title `Drop this filter`.

| Chip | Text | Shown on tab | A click |
|------|------|--------------|---------|
| Kind | `Kind: calls, instantiates` | both | sets the filter to every kind |
| Text | `Selection: “Visitor”` | see below | clears that text filter |
| Hidden, one node | `Uses: java hidden` | see below | empties that tree's hidden nodes |
| Hidden, several | `Uses: 3 hidden` | see below | empties that tree's hidden nodes |

- The kind chip names the preset when the filter equals one (`Kind: Usage`).
  Otherwise it lists up to three kind labels in the order of §6.3 and adds
  `+n` for the rest (`Kind: calls, instantiates, casts +2`).
- The term of a text chip stands in typographic quotation marks, which
  tells it apart from a pick chip of the same tree.
- Chips of `Used by` appear on the `Incoming dependencies` tab, chips of
  `Uses` on the `Outgoing dependencies` tab, chips of `Selection` on both.
  This is the rule the pick chips follow.

**Clear filters.** A text button `Clear filters` follows the last chip while
any filter parameter is set, on either tab. It resets all seven filter
parameters (§7) and leaves the picks.

### 6.7 The list under a kind filter

| Cell | Content |
|------|---------|
| `Kind` | the kinds of the dependency that are in the filter, with their counts |
| `References` | the filtered references |
| Row tooltip | as before, with the filtered references; when they are fewer than the weight, the line ends with ` (w in all kinds)` |

The count line above the list shows the size and the references of the
filtered set.

### 6.8 Empty states

![The empty state of the list](mockups/06-empty-state.png)

**List.** When the list is empty and a filter that applies to it is active,
the page asks the server for two more counts: the set without the kind
filter, and the set without any filter. Picks stay applied in both.

| Condition | Message | Buttons |
|-----------|---------|---------|
| kind filter active and the set without it is not empty | `No incoming dependencies match the filters.` `Without the kind filter: 3 dependencies · 7 references.` | primary `Clear kind filter`, secondary `Clear filters` |
| otherwise, the set without filters is not empty | `No incoming dependencies match the filters.` `Without filters: 3 dependencies · 7 references.` | primary `Clear filters` |
| otherwise | the message the page shows without filters | none |

The word `incoming` becomes `outgoing` on the other tab.

**Tree.** When `Used by` or `Uses` has no row and a filter that applies to
it is active, the column shows `Nothing matches the filters.` in the style
of the existing empty text. When the `Selection` tree has no row under a
text filter, it shows the same text.

### 6.9 Texts and tokens

Every text of §6 is given verbatim where it is introduced. The gestures
popover of the dependencies panel gains three rows.

| Gesture | Text |
|---------|------|
| `Funnel in a heading, /` | `Filter that tree by name` |
| `Right-click › Hide` | `Take a node and everything below it out` |
| `Funnel in the header` | `Choose the kinds of dependency` |

One design token is added.

| Token | Value | Use |
|-------|-------|-----|
| `--hg-match-bg` | `#FFE9A8`, written as `oklch()` like its neighbours | background of the matching part of a label |

`--hg-fg` on `--hg-match-bg` keeps a contrast above 4.5:1.

---

## 7. Page state and URL

Filters are part of the URL, like every other state of the page. A URL with
filters reproduces the page exactly.

| Parameter | Value | Absent means |
|-----------|-------|--------------|
| `dependency_kinds` | kind ids, comma-separated, in the order of §6.3 | every kind |
| `used_by_filter` | the term | no text filter |
| `selection_filter` | the term | no text filter |
| `uses_filter` | the term | no text filter |
| `used_by_hidden_ids` | node ids, comma-separated | nothing hidden |
| `selection_hidden_ids` | node ids, comma-separated | nothing hidden |
| `uses_hidden_ids` | node ids, comma-separated | nothing hidden |

The names follow the existing parameters (`used_by_id`,
`used_by_expanded_ids`, `dependency_directions`). Read and write them through
the mechanism that `dependency_directions` uses.

**Normalisation.**

- A kind id that the graph does not know is dropped. A list that is empty
  after that, or that names every kind, removes the parameter. This step
  waits until `dependencyKinds` is loaded.
- A term is trimmed and cut to 100 characters. An empty term removes the
  parameter.
- A hidden id is kept even when the current sets do not contain the node.
  It takes effect when they do.

**Lifetime.**

| Event | Effect on the filter parameters |
|-------|----------------------------------|
| The selection changes | `selection_filter` and `selection_hidden_ids` are removed. The other five stay. |
| The hierarchy view changes | The three `*_hidden_ids` are removed. The other four stay. |
| The direction changes | Nothing. The filters of a column that is not shown stay set and take effect when it returns. |
| The `Structure` page is opened | The parameters are not carried over. |

**Why the kind filter and the `Uses` filters survive a new selection.** A
user who has removed the JDK or has narrowed the page to inheritance wants
to keep that while walking through the hierarchy.

**History.** Typing in a filter field replaces the current history entry.
Every other filter change behaves as a pick does.

---

## 8. Server contract

Filtering happens on the server. The list is paged on the server and the
tree counts are computed there, so a client-side filter could not produce
consistent numbers.

### 8.1 Schema additions

```graphql
"""
Constraints on a dependency set, in addition to a node selection.
Every field is optional; an absent field does not constrain.
"""
input DependencyFilter {
  "Kind ids. A dependency passes when it has at least one of them."
  kinds: [String!]
  "Case-insensitive substring; constrains the source endpoint."
  sourceText: String
  "Case-insensitive substring; constrains the target endpoint."
  targetText: String
  "Node ids; a source endpoint at or below one of them is removed."
  hiddenSourceIds: [ID!]
  "Node ids; a target endpoint at or below one of them is removed."
  hiddenTargetIds: [ID!]
}

type HierarchicalGraph {
  # existing fields unchanged
  "Every dependency kind id that occurs in this graph, ordered by id."
  dependencyKinds: [String!]!         # added
}

type DependencySet {
  # existing fields unchanged
  filteredDependencies(
    nodeSelection: [NodeSelection!]!
    filter: DependencyFilter          # added
  ): FilteredDependencies!
}

type FilteredDependencies {
  # existing fields unchanged
  "References per kind over this set, for the kinds the filter allows."
  kindCounts: [DependencyKindCount!]!  # added
}

type NodeSet {
  # existing fields unchanged
  orderedAdjacencyMatrix(
    kinds: [String!]                  # added
  ): OrderedAdjacencyMatrix!

  """
  Ids of the descendants of these nodes that match the text themselves.
  With includePredecessors, also the ids of their predecessors up to and
  including these nodes.
  """
  matchingDescendantIds(              # added
    text: String!
    includePredecessors: Boolean! = false
  ): [ID!]!
}
```

### 8.2 Semantics

**`filter` on `filteredDependencies`.** The filter and the node selection
are combined as §4.4 describes. Every field of the returned
`FilteredDependencies` reflects the filtered set.

| Field | Under a filter |
|-------|----------------|
| `size` | number of dependencies that pass |
| `references` | sum of their filtered references (§4.1) |
| `dependencies`, `dependencyPage` | the dependencies that pass, in the existing order; `pageInfo.totalCount` equals `size` |
| `filteredChildrenWithCounts` | children with at least one passing dependency; `dependencies` and `references` are filtered |
| `filteredChildren`, `filteredChildrenIds` | the same children |
| `nodes`, `nodeIds`, `referencedNodes`, `referencedNodeIds` | derived from the passing dependencies |
| `kindCounts` | per kind allowed by `kinds`, the sum of that kind's counts over the passing dependencies; kinds with a sum of 0 are omitted; ordered by kind id |

**`dependencyKinds`.** The list is the vocabulary of the kind filter. It
depends on the graph only, not on the view or on a selection.

**`Dependency`.** `weight` and `kinds` of a `Dependency` are the same with
and without a filter. The client derives the filtered values of a row from
`kinds` (§9.4).

**`kinds` on `orderedAdjacencyMatrix`.** A cell value is the sum of the
filtered references between its row node and its column node. A cell whose
value is 0 is omitted, as it is without the argument. Without the argument
the field behaves as before.

**`matchingDescendantIds`.** A node matches as §4.2 defines. Descendants are
considered down to types; the members of a type are not. The ids are those
of the nodes that `children(compact: true)` returns, so that the client can
compare them with the rows of its trees.

**Text matching.** One function implements the node match of §4.2 and is
used by `sourceText`, `targetText` and `matchingDescendantIds`. Comparison is
case-insensitive in the root locale.

### 8.3 Edge cases

| Situation | Effect |
|-----------|--------|
| `filter` is absent, or every field is absent | the result equals the result without the argument |
| `kinds` is an empty list | no dependency passes |
| `kinds` names an unknown kind id | the id is ignored |
| `sourceText` or `targetText` is blank | no constraint |
| A text is longer than 200 characters | the request is rejected with a GraphQL error |
| A hidden id is unknown, or lies outside the set | no effect |
| `matchingDescendantIds` with a blank text | an empty list |

### 8.4 Obligations

- Give every added field, argument and input field a description in the
  schema, in the style of the existing ones. The schema is also read by
  agents that query Hierograph directly.
- Cover the semantics with tests on the fixture of §5 (§12.1).
- Update the component specifications in the `spec/` folders of the modules
  that change, following `Hierograph — Writing Specifications`.

---

## 9. Client implementation

Names in this section are suggestions. Follow the conventions of the code.

### 9.1 State

```ts
type TreeSide = 'used_by' | 'selection' | 'uses';

interface TreeFilter {
  text: string;          // '' = inactive
  hiddenIds: string[];   // [] = inactive
}

interface DependencyFilters {
  kinds: string[] | null;               // null = every kind
  trees: Record<TreeSide, TreeFilter>;
}
```

One hook reads the seven parameters of §7 into this shape, applies the
normalisation, and offers one setter per change (`setKinds`, `setText`,
`hide`, `show`, `showAll`, `clearAll`). No filter state lives outside the
URL, apart from the transient text of a field during the 200 ms pause.

### 9.2 From page state to server filter

```ts
function toServerFilter(f: DependencyFilters, set: 'incoming' | 'outgoing') {
  const source = set === 'incoming' ? f.trees.used_by : f.trees.selection;
  const target = set === 'incoming' ? f.trees.selection : f.trees.uses;
  return {
    kinds: f.kinds,                              // null when inactive
    sourceText: source.text || null,
    targetText: target.text || null,
    hiddenSourceIds: source.hiddenIds,
    hiddenTargetIds: target.hiddenIds,
  };
}
```

When every field is inactive the function returns `null`, and the request
is the same as it is without this feature.

### 9.3 Queries

**The rule.** Every query of the page that reads a dependency set passes
the filter of that set. This includes the requests that determine which
rows are faded for a pick.

| Query | Change |
|-------|--------|
| `DependencySetPage` | add `$filter: DependencyFilter`, pass it to both `filteredDependencies` calls |
| `DependencySetChildren` | the same |
| `DependencySet` | unchanged; its unfiltered sizes tell an empty selection from an empty filter result |
| `HierarchyArcs` | add `$kinds: [String!]`, pass it to `orderedAdjacencyMatrix` |
| `HierarchyTreeChildren` | unchanged; it never passes `kinds`, so the order of the hierarchy is stable |
| `DependencyKinds` (added) | `hierarchicalGraph { dependencyKinds }`, cached for the graph generation |
| `DependencyKindCounts` (added) | `kindCounts` of the incoming and of the outgoing set, with the filter of that set and `kinds: null` |
| `SelectionMatches` (added) | `nodes(ids: $selected) { matchingDescendantIds(text: $text, includePredecessors: true) }` |
| `HiddenNodes` (added) | `nodes(ids: $hidden) { nodes { id text type } }` plus the display text, for the hidden popover and the chips |
| `DependencyEmptyHint` (added) | the two counts of §6.8, requested only while the list is empty under a filter |

- The filter is part of every query key.
- While a filtered request is pending, the previous result stays on screen.
  Trees and list do not flash empty between two terms.
- `DependencyKindCounts` runs when the popover opens and while it is open.
- The GraphQL documents are compiled into typed documents. Regenerate them.

### 9.4 Derived values of a list row

```ts
const shown = filters.kinds
  ? dep.kinds.filter(k => filters.kinds.includes(k.kind))
  : dep.kinds;
const references = shown.reduce((sum, k) => sum + k.count, 0);
```

`shown` feeds the existing formatter of the `Kind` cell. `references` feeds
the `References` cell and the tooltip.

### 9.5 Kind metadata

One module holds the table of §6.3: the groups, their kind ids, the order
and the presets. The kinds the popover lists are the `dependencyKinds` of
the graph. A kind that `kindCounts` does not return has the count 0. Nothing
else in the client names a kind id.

### 9.6 Trees while filtering

**`Used by` and `Uses`.** The server narrows the rows. The client decides
which rows to expand automatically: a row is expanded when its own label
does not match (the node match of §4.2, on the `text` and the display text
it already has) and the budget of 25 is not used up. Keep the automatic
expansion in component state, separate from `*_expanded_ids`.

**`Selection`.** The tree is built from the hierarchy, not from a dependency
set. Under a text filter the client requests `SelectionMatches` and shows a
row when its id is in the result or one of its shown predecessors matches
itself. Automatic expansion works as above. Hidden nodes are removed before
rendering.

**Marking.** A function splits a label at the first case-insensitive
occurrence of the term and wraps the match in `<mark>` with the background
token. A label truncated by CSS keeps its full text in the DOM, so the mark
may fall into the cut-off part; that is acceptable.

### 9.7 Components

| Component | Notes |
|-----------|-------|
| `KindFilterButton`, `KindFilterPopover` | built on the popover the status and gestures buttons use |
| `TreeFilterButton`, `TreeFilterField` | one instance per column |
| `HiddenNodesButton`, `HiddenNodesPopover` | one instance per column |
| filter chips | the existing chip component with the title `Drop this filter` |
| context menu items | added to the existing menu of the dependency trees |
| empty states | extend the existing empty states of list and trees |

---

## 10. Accessibility and keyboard

| Control | Requirement |
|---------|-------------|
| Kind button | a `button` with `aria-haspopup="dialog"`, `aria-expanded`, and the accessible name of §6.2 |
| Kind popover | focus moves into it on open and returns to the button on close; `Esc` closes it without clearing the selection |
| Presets | `button` elements with `aria-pressed` |
| Kind checkboxes | native `input type="checkbox"` inside a `label`; the group headings label their checkboxes through `role="group"` and `aria-labelledby` |
| `only` | a `button` with the accessible name `Only calls` (the kind label); reachable with `Tab` |
| Tree filter button | a `button`; hidden with `opacity`, never with `display: none`, so that `Tab` reaches it and makes it visible |
| Tree filter field | an `input` with the accessible name of §6.4 |
| Hidden button and popover | as the kind button and popover; each `Show` button is named `Show java` (the display text) |
| Chips | the accessible name starts with `Drop` and names the filter: `Drop the kind filter`, `Drop the Selection filter “Visitor”`, `Show the 3 hidden nodes in Uses` |
| Count line | an `aria-live="polite"` region, so that a filter change announces the new counts |
| Targets | every added control is at least 24 × 24 px |

**Keys.**

| Key | Where | Effect |
|-----|-------|--------|
| `/` | focus inside a tree column | opens that column's filter field |
| `Esc` | filter field | clears the filter and closes the field |
| `Enter`, `↓` | filter field | moves the focus into the tree |
| `Esc` | a popover | closes the popover |

The `/` key is ignored while the focus is in a text input.

**Limit.** The rows of the three dependency trees are not focusable, so
`Hide` is reachable with the pointer only, as picking is. Section 14 lists
this as outside this work.

---

## 11. Work packages

Each package leaves the application in a working state. Packages 1 and 2
deliver the kind filter on their own.

| WP | Title | Depends on | Content |
|----|-------|------------|---------|
| 1 | Server: kind filter | — | `dependencyKinds`; `DependencyFilter` with `kinds`; `filter` on `filteredDependencies`; `kindCounts`; `kinds` on `orderedAdjacencyMatrix`; tests §12.1 for S0 and S1 |
| 2 | Client: kind filter | 1 | filter state and URL (§7, §9.1, §9.2) for `dependency_kinds`; kind button and popover (§6.2, §6.3); kind chip; list cells (§6.7); arcs; `Clear filters` |
| 3 | Server: text and hidden | 1 | the remaining fields of `DependencyFilter`; `matchingDescendantIds`; edge cases §8.3; tests §12.1 for S2 and S3 |
| 4 | Client: hiding | 2, 3 | context menu items; hidden button and popover (§6.5); hidden chips; `*_hidden_ids`; lifetime rules |
| 5 | Client: text filter | 2, 3 | filter button and field (§6.4); automatic expansion; marking; `Selection` tree narrowing (§9.6); text chips; `*_filter` |
| 6 | Empty states and help | 2, 4, 5 | list and tree empty states (§6.8); gestures popover rows (§6.9) |
| 7 | Specifications | 1–6 | component specifications of the changed modules |

---

## 12. Acceptance tests

### 12.1 Server, on the fixture of §5

Build a graph with the module, packages, types and dependencies of §5 and
select `com.example.billing`.

| # | Request on the outgoing set | Expected |
|---|------------------------------|----------|
| A1 | no filter | `size` 5, `references` 20 |
| A2 | `kinds: [calls, instantiates]` | `size` 4, `references` 13; D5 is not in the page |
| A3 | A2 plus `sourceText: "invoice"` | `size` 3, `references` 8 |
| A4 | A3 plus `hiddenTargetIds: [<java>]` | `size` 2, `references` 5 |
| A5 | A4, `filteredChildrenWithCounts` at the root, target side | one child `billing-core` with `dependencies` 2, `references` 5 |
| A6 | A4 with `kinds: null`, `kindCounts` | `calls 4`, `has_type 2`, `instantiates 1`, `parameter_type 2` |
| A7 | `sourceText: "INVOICE"` | the same result as `"invoice"` |
| A8 | `sourceText: "billing-core"` | `size` 5: the module's display text matches, so every type below it passes |
| A9 | `targetText: "money"` | `size` 3 (D1, D3, D5): the package name matches |
| A10 | `kinds: []` | `size` 0 |
| A11 | `kinds: [calls, no_such_kind]` | the same result as `kinds: [calls]` |
| A12 | `matchingDescendantIds(text: "line")` on the selection | the id of `Invoice$Line` only |
| A13 | `orderedAdjacencyMatrix(kinds: [returns])` on the nodes `com.example.billing`, `com.example.money`, `External Types` | one cell, from `com.example.billing` to `External Types`, value 1 |
| A14 | `dependencyKinds` | `calls`, `has_type`, `instantiates`, `parameter_type`, `returns` |

### 12.2 Server, invariants on any graph

1. **Neutral filter.** A filter with every field absent returns the same
   `size`, `references` and pages as no filter.
2. **Kinds partition references.** The sum of `references` over the
   single-kind filters of all kinds equals `references` without a filter.
3. **Kind counts add up.** The sum of `kindCounts` equals `references`.
4. **Monotony.** Adding a constraint never increases `size` or `references`.
5. **Children add up.** At every level the sums of `dependencies` and of
   `references` over `filteredChildrenWithCounts` equal those of the parent.

### 12.3 User interface

Run these on any loaded graph with a selection that has incoming and
outgoing dependencies.

| # | Steps | Expected |
|---|-------|----------|
| U1 | Open the page without filter parameters | No filter control is visible except the kind button; requests carry no `filter` |
| U2 | Open the kind popover, click `Inheritance` (on a graph with both kinds) | The button reads `2 of m`; a chip `Kind: Inheritance` appears; the URL holds `dependency_kinds=extends,implements`; tree counts, count line and arcs change together |
| U3 | In U2, read a list row | The `Kind` cell names only `extends` or `implements`; `References` equals the sum of those counts |
| U4 | In the popover untick kinds until one is left | Its checkbox is disabled |
| U5 | Click `only` on `calls` | The filter is `calls` alone |
| U6 | Sum the top-level counts of `Uses` | The sum equals the dependency count of the `Outgoing dependencies` tab |
| U7 | Hover the `Uses` heading, click the funnel, type a package name | After the pause the tree shows only matching branches, expanded to the matches, with the term marked; a chip `Uses: “…”` appears on the outgoing tab |
| U8 | Press `Esc` in the field | The filter is cleared, the field closes, the selection stays |
| U9 | Right-click a node in `Uses`, choose `Hide` | The node disappears; the heading shows `1 hidden`; a chip `Uses: <name> hidden` appears; counts drop accordingly |
| U10 | Open the hidden popover, click `Show` | The node returns; the hidden button disappears |
| U11 | Hide a node that is the current pick | The pick is dropped together with its chip |
| U12 | With filters on `Uses` and a kind filter, select another hierarchy node | Both stay active; `selection_filter` and `selection_hidden_ids` are gone |
| U13 | Set a kind filter that leaves the list empty | The empty state names the kind filter, shows the counts without it and offers `Clear kind filter` |
| U14 | Click `Clear filters` | All seven parameters are gone; the picks remain |
| U15 | Reload the page with a filtered URL | The page shows the same state |
| U16 | Switch the direction to `Incoming` with a `Uses` filter set, then back | The `Uses` filter is still active |
| U17 | Use `Tab` only | Kind button, filter buttons, field, hidden button, chips and `Clear filters` are all reachable and operable |
| U18 | Expand rows in the hierarchy with a kind filter set | The order of the hierarchy rows is the same as without the filter |

---

## 13. Decisions taken

These decisions shape the document. Each can be reversed by the owner before
the work starts; the table names what would change.

| # | Decision | Alternative | Reason |
|---|----------|-------------|--------|
| 1 | A filter constrains the dependency set. | A tree filter only narrows what the tree displays. | Tree, counts and list must agree. |
| 2 | Filtering runs on the server. | Client-side filtering. | Paging and counts are computed on the server. |
| 3 | Text matching is a case-insensitive substring. | Glob or regular expression. | It covers finding a node; it needs no syntax. |
| 4 | A matching package or module passes everything below it. | Only the node itself matches. | Filtering for a package name is the common case. |
| 5 | The kind filter and the filters of `Used by` and `Uses` survive a new selection; those of `Selection` do not. | Clear everything on a new selection. | Noise removal is meant to last; a `Selection` filter names content of one selection. |
| 6 | The arcs follow the kind filter only. | Arcs ignore filters, or follow all of them. | An arc to a row that `Used by` no longer lists would contradict the panel; tree-local filters are not about the hierarchy. |
| 7 | A hidden node leaves no row in the tree. | A struck-through row with `Show`. | Hiding is for removing noise; the heading button and the chip keep it findable. |
| 8 | There is no `Show only this` item. | Add it next to `Hide`. | A pick already does that. |
| 9 | Column headings show no `n of m` count. | Show how many types pass. | The `Selection` side belongs to two sets, so the number has no single definition. |
| 10 | The last selected kind cannot be unticked. | An empty filter means every kind. | A control whose empty state means the opposite is confusing. |
| 11 | Kind tokens in the `Kind` column are not clickable. | Click a kind for `only` and `hide`. | It would add many tab stops to the table; the popover covers the need. |

---

## 14. Boundaries

| Not in this work | Where it belongs |
|------------------|------------------|
| Filters on the `Structure` page | a separate design; the server filter is reusable |
| A filter field for the hierarchy tree | a separate design |
| Glob patterns, regular expressions, a typed query line | a later extension of the text filter |
| Filters by node type or by minimum weight | later fields of `DependencyFilter` |
| Saved or named filter sets | a later feature on top of the URL parameters |
| Keyboard focus for the rows of the dependency trees | a separate piece of work; `Hide` then gets a key |
| Changes to hierarchy views and their excluded nodes | the view documents |

Keeping these out keeps the feature to one concept, three controls and one
server argument.

---

## Appendix A: Mock-ups

Each mock-up exists as an image and as a standalone HTML file with the exact
styles. The HTML files load IBM Plex from Google Fonts.

| # | Shows | Image | HTML |
|---|-------|-------|------|
| 1 | The page with a kind filter, a `Selection` text filter and a hidden node in `Uses` | `mockups/01-filters-active.png` | `mockups/01-filters-active.html` |
| 2 | The kind popover | `mockups/02-kind-popover.png` | `mockups/02-kind-popover.html` |
| 3 | A tree column at rest, on hover, while filtering | `mockups/03-tree-column-states.png` | `mockups/03-tree-column-states.html` |
| 4 | The context menu with `Hide` and `Filter this tree…` | `mockups/04-context-menu.png` | `mockups/04-context-menu.html` |
| 5 | The hidden popover | `mockups/05-hidden-popover.png` | `mockups/05-hidden-popover.html` |
| 6 | The empty state of the list | `mockups/06-empty-state.png` | `mockups/06-empty-state.html` |

**Where the mock-ups simplify.**

- Numbers, and class names ending in `…`, are illustrative.
- The hierarchy arcs are not drawn.
- The direction icons and tree chevrons are text glyphs, not the icons of
  the application.
- Mock-up 1 shows the hierarchy of a grouped view; the tests of §12.3 do not
  depend on it.
- Mock-up 3 draws the `/` key as a key cap next to the filter button. The
  application names the key in the button's title.

---

## Appendix B: Baseline of the running application

### B.1 GraphQL types the feature builds on

```graphql
type Dependency {
  id: ID!
  sourceNode: Node!
  targetNode: Node!
  type: String!            # "DEPENDS_ON" on every dependency observed
  weight: Int!
  kinds: [DependencyKindCount!]!
}

type DependencyKindCount { kind: String!  count: Int! }

type DependencySet {
  size: Int!
  references: Int!
  dependencies: [Dependency!]!
  dependencyPage(pageNumber: Int!, pageSize: Int!): DependencyPage
  filteredChildrenWithCounts(parentNode: ID!, parentNodeType: NodeType!,
                             compact: Boolean! = false): [FilteredChild!]!
  filteredDependencies(nodeSelection: [NodeSelection!]!): FilteredDependencies!
  # further fields omitted
}

type FilteredChild { node: Node!  dependencies: Int!  references: Int! }

input NodeSelection { selectedNodeIds: [ID!]!  selectedNodesType: NodeType! }
enum NodeType { SOURCE TARGET }

type NodeSet {
  nodes: [Node!]!
  incomingDependencies: DependencySet!
  outgoingDependencies: DependencySet!
  orderedAdjacencyMatrix: OrderedAdjacencyMatrix!
  # further fields omitted
}

type OrderedAdjacencyMatrix {
  orderedNodes: [Node!]!
  cells: [Cell!]!          # Cell { row: Int!  column: Int!  value: Int! }
  stronglyConnectedComponents: [StronglyConnectedComponent!]!
}
```

`FilteredDependencies` repeats the fields of `DependencySet` except
`filteredDependencies` and adds `nodes`, `nodeIds`, `referencedNodes` and
`referencedNodeIds`, each with `nodeType` and `includePredecessors`.

### B.2 Facts about the data

| Fact | Observation |
|------|-------------|
| Weight | On all 6,535 dependencies of the graph, `weight` equals the sum of the kind counts. |
| Kinds | 15 kind ids occur: `annotated_by`, `annotation_value`, `calls`, `casts`, `catches`, `class_literal`, `extends`, `has_type`, `implements`, `instantiates`, `parameter_annotated_by`, `parameter_type`, `reads_field`, `returns`, `type_argument`. |
| Several kinds | More than half of the dependencies carry more than one kind. |
| Node types | `java.module`, `java.package`, `java.class`, `external.type`. |
| Module | `text` is the Maven coordinate (`io.hierograph:hierograph-maven-plugin:0.4.0-SNAPSHOT`), the display text is the artifact name, with ` (test)` for test artifacts. |
| Package | `text` is the fully qualified name; a folded package lists the folded names in `compactedFrom`. |
| Type | `text` is the fully qualified name, the display text the simple name including `$`. |
| Endpoints | Source and target of a dependency are types. Types have children, which the dependency trees do not show. |

### B.3 Queries the page sends

| Operation | Purpose | Key variables |
|-----------|---------|---------------|
| `DependencySet` | the selected nodes and the unfiltered sizes of both sets | `$ids` |
| `DependencySetPage` | one page of the list | `$ids`, `$incoming`, `$picks: [NodeSelection!]!`, `$picked`, `$page`, `$pageSize` (50) |
| `DependencySetChildren` | the children of one row of `Used by` or `Uses`, with counts | `$ids`, `$incoming`, `$picks`, `$parent`, `$side: NodeType!` |
| `DependencyPickPath` | the predecessors of a picked node | `$id` |
| `HierarchyTreeChildren` | the children of a hierarchy row, in levelled order when `$ordered` | `$id`, `$ordered` |
| `HierarchyArcs` | the adjacency matrix of the visible hierarchy rows | `$ids` |
| `NodeCopyDetails` | the data for `Copy` | `$id`, `$withSource` |

`DependencySetPage` and `DependencySetChildren` call
`filteredDependencies(nodeSelection: $picks)` on `incomingDependencies` or
`outgoingDependencies`, chosen with `@include` and `@skip` on `$incoming`. A
pick in `Used by` is sent as `{selectedNodeIds: [id], selectedNodesType:
SOURCE}`, a pick in `Uses` with `TARGET`.

### B.4 URL parameters

`view`, `selected_ids`, `expanded_ids`, `used_by_id`, `uses_id`,
`selection_part_id`, `used_by_expanded_ids`, `selection_expanded_ids`,
`selection_collapsed_ids`, `uses_expanded_ids`, `dependency_list`
(`incoming` or `outgoing`), `dependency_directions` (`incoming` or
`outgoing`; absent means both).

Picking a node in `Uses` removes `used_by_id` and sets
`dependency_list=outgoing`.

### B.5 Interface anchors

| Part | Anchor |
|------|--------|
| Trees | `[role=tree]` with `aria-label` `Hierarchy`, `Used by`, `Selection`, `Uses` |
| Row of a dependency tree | `li[role=treeitem] > div`, 24 px high; the count is a `span` with the title `n dependencies, m references` |
| Column heading | `h3` with the tree name inside a `div` whose `title` holds the long description |
| Panel heading | `[role=heading][aria-level="2"]` reading `Dependencies of <name>`, followed by the `Clear selection` button |
| Direction control | `[role=radiogroup][aria-label="Directions"]` with three `[role=radio]` buttons |
| Chip | `button` with `aria-label` starting `Drop` and the title `Drop this pick` |
| Count line | `h3` reading `n dependencies · m references` inside the tab panel |
| Kind formatter | maps `kinds` to `calls 2, has type 1` by replacing underscores |
| Panel layout | `react-resizable-panels` with the ids `start-columns` and `start-dependencies` |

### B.6 Context menus and gestures

| Tree | Context menu items |
|------|--------------------|
| `Hierarchy` | `Select`, `Add to the selection`, `Expand`, `Copy` |
| `Used by`, `Uses` | `Expand all`, `Collapse all`, `Copy` |
| `Selection` | `Select`, `Expand all`, `Collapse all`, `Copy` |

The gestures popover of the dependencies panel lists: click to pick, click
again to drop the pick, chevron to expand or collapse, right-click for the
menu, and the clear button or `Esc` to clear the selection.

The three dependency trees have `tabindex="-1"`; their rows are not
focusable. The expand buttons are the only tab stops inside them.

### B.7 Existing empty texts

`Nothing outside <name> depends on it.` and, for several selected nodes,
`Nothing outside the selected nodes depends on them.`

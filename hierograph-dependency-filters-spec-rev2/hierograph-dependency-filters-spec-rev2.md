# Hierograph Dependency Filters — Implementation Specification, Revision 2

**Dependency filters** let a user of the Hierograph web UI narrow the
Dependencies page to the dependencies of interest: by **kind** (calls,
extends, …) and by **ignoring nodes** in each of the three dependency trees,
with everything below them. This document specifies the behaviour, the user
interface, the page state, the server contract and the work packages.

Revision 2 replaces the name filter of revision 1 by a **checkbox tree**. The
use case is "ignore this package, ignore that package with all its
subpackages, ignore these classes". Revision 1 is implemented; §2.2 lists
what changes against it.

It is written for the agent that implements the change. It describes the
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
list of the type-to-type dependencies below. On a real code base noise gets
in the way of reading it: the JDK, the Kotlin standard library, test
artifacts and annotations dominate the trees and the list.

Dependency filters remove that noise. They follow three design goals.

**Zero pixels when inactive.** A page without filters shows one icon button
in the panel header and nothing else. Controls appear on hover, on focus or
on demand.

**One model.** A filter constrains the dependency set, exactly as a pick
does. Trees, counts, arcs and list are computed from the same filtered set,
so every number on the page agrees with every other.

**Every active filter is visible.** An active filter shows as a chip next to
the dependency count and as a state on the control that set it. A count of
zero always names the filter that caused it.

---

## 2. Basis

### 2.1 What was inspected

The facts about existing behaviour in this document were read from running
instances, not from the source code.

| Aspect | Value |
|--------|-------|
| Version | `0.4.0-SNAPSHOT` with revision 1 implemented, inspected on 2026-11-29 |
| Graph | the `io.hierograph` workspace itself, default view |
| Sources | GraphQL introspection of `/graphql`, the requests the page sends, the DOM of the development UI |
| Not inspected | the source code of UI and server |

Before changing anything, locate each named query, component and parameter
in the source and confirm it. Where the code suggests a better place or name
for something, keep the semantics of this document and follow the code's
conventions. Appendix B lists the observed facts in full.

### 2.2 Changes from revision 1

Revision 1 is implemented as specified: the schema, the URL parameters, the
controls and the chips match it (Appendix B.8). The kind filter stays as it
is. The table lists everything else.

| Area | Revision 1 | Revision 2 |
|------|------------|------------|
| Concept | hidden nodes | **ignored nodes**, with **kept nodes** as exceptions below them (§4.2) |
| Concept | text filter that constrains the dependency set | removed; a **search** narrows only what a tree in edit mode displays (§4.3) |
| Server input | `hiddenSourceIds`, `hiddenTargetIds` | renamed to `ignoredSourceIds`, `ignoredTargetIds`; `keptSourceIds`, `keptTargetIds` added; the nearest mark decides (§8) |
| Server input | `sourceText`, `targetText` | unchanged; the client sends them only for a tree in edit mode |
| Server | `kindCounts`, `dependencyKinds`, `matchingDescendantIds`, `kinds` on `orderedAdjacencyMatrix` | unchanged |
| URL | `used_by_filter`, `selection_filter`, `uses_filter` | removed; the search term is component state |
| URL | `used_by_hidden_ids`, `selection_hidden_ids`, `uses_hidden_ids` | replaced by `*_ignored_ids` and `*_kept_ids` (§7) |
| Column heading | filter button that opens the text field; `n hidden` button that opens a popover | one **ignore button**: a funnel, or `n ignored`; it switches the tree into **edit mode** (§6.4, §6.5) |
| Tree | no checkboxes | checkboxes with three states while in edit mode |
| Text field | filter with chip and URL parameter | search field inside edit mode (§6.6) |
| Hidden popover | lists the hidden nodes | removed; edit mode shows them in place |
| Context menu | `Hide`, `Filter this tree…` | `Ignore` (`Keep` on an ignored row), `Ignore nodes…` (§6.7) |
| Chips | kind, text, hidden | kind, ignored (§6.8) |
| Automatic expansion, marking of matches | whenever a text filter is set | only in edit mode with a search term |
| Kind button and popover, list cells, empty states, `Clear filters` | — | unchanged |

There is no migration of URLs. The removed parameters are no longer read.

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

**Filter.** One of the two constraints on the dependency sets: the **kind
filter**, and the **ignored nodes** of a tree.

**Mark.** The entry of a node in the ignored nodes or in the kept nodes of a
tree.

**Edit mode.** The state of a tree in which its rows carry checkboxes and
ignored nodes are visible.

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

### 4.2 Ignored and kept nodes

Each of the three trees has two sets of node ids: the **ignored nodes** and
the **kept nodes**.

**The nearest mark decides.** For an endpoint, look at the endpoint itself
and then at its predecessors, nearest first. The first node that carries a
mark decides:

| Nearest mark | The endpoint is |
|--------------|-----------------|
| ignored | ignored |
| kept | kept |
| none | kept |

A dependency whose endpoint on that side is ignored leaves the filtered set.

**Why kept nodes.** A checkbox tree invites "ignore `java`, but keep
`java.util`". With ignored nodes alone that would have to be stored as "every
child of `java` except `java.util`": a long list, and wrong as soon as the
graph gains another child. Two sets with the nearest-mark rule store it as
two marks and stay correct.

**Normal form.** The client keeps the marks of a tree in a normal form:

1. No node is in both sets.
2. Every mark differs from the state the node would have without it. An
   ignored mark sits on a node that its predecessors leave kept; a kept mark
   sits on a node that its predecessors make ignored.

It follows that every kept mark has an ignored mark above it, and that a
tree without ignored marks has no marks at all.

**Limits.**

- A root of the `Selection` tree cannot be ignored.
- Ignored nodes are page state. They are unrelated to the excluded nodes of
  a hierarchy view.

### 4.3 Search

A tree in edit mode has a search field. The search term narrows what that
tree displays, so that the user finds the node to tick or untick. It never
changes a dependency set, a count outside that tree, or the list.

Matching is a case-insensitive substring test on the trimmed term.

- A **node matches** when the term occurs in its display text, or, for a
  package or a type, in its fully qualified name (`text`).
- The tree shows a row when the node matches, contains a match, or lies
  below a match.

For a module, `text` holds the Maven coordinates including the version;
matching it would make a term such as `0.4` match every module. The rule
therefore uses the display text for modules.

### 4.4 Combination

A dependency belongs to a filtered set when it passes the kind filter and
the picks, and neither of its endpoints is ignored on its side.

| Constraint | Incoming set | Outgoing set |
|------------|--------------|--------------|
| Kind filter | applies | applies |
| Marks of `Used by` | source side | — |
| Marks of `Selection` | target side | source side |
| Marks of `Uses` | — | target side |

### 4.5 Kind counts

The kind popover shows a number next to each kind: the references of that
kind in the sets on display, computed with every constraint except the kind
filter itself. This is the usual behaviour of a facet: the number tells what
ticking the box would add.

With the direction set to `Both` the number is the sum over the incoming and
the outgoing set. With `Incoming` or `Outgoing` it covers that set only.

### 4.6 The Selection tree

The `Selection` tree shows the selected nodes and, below them, the nodes that
take part in the sets on display, with a count, as `Used by` and `Uses` do.

- It follows the filters and the direction; an ignored node is not shown
  outside edit mode.
- A node that is not the selection's end of a dependency on display is not
  shown; there is no row that collects such nodes. A selected node is
  always shown.
- The picked row stays when a filter makes it stop taking part: muted,
  counted 0.

### 4.7 The hierarchy

- The hierarchy tree, its content and its order never change with a filter.
- The arcs of the selection follow the **kind filter only**: an arc is drawn
  when filtered references exist between the two rows.
- Ignored nodes do not affect the arcs. The arcs relate the selection to
  hierarchy rows; ignored nodes narrow the panel.

### 4.8 Picks and filters

Picks and filters are independent constraints. Ignoring a node that is a
pick, or contains one, drops that pick. Entering or leaving edit mode does
not touch the picks.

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

In the `Uses` tree the external types sit below `External Types`:
`External Types › java › java.math › BigDecimal` and
`External Types › org › org.slf4j › Logger`.

### 5.1 Filters applied one after the other

| Step | Filter added | Dependencies kept (filtered references) | Dependencies | References |
|------|--------------|------------------------------------------|--------------|------------|
| S0 | none | D1 (7), D2 (4), D3 (2), D4 (6), D5 (1) | 5 | 20 |
| S1 | kinds `calls`, `instantiates` | D1 (4), D2 (3), D3 (1), D4 (5) | 4 | 13 |
| S2 | `Ledger` ignored in `Selection` | D1 (4), D2 (3), D3 (1) | 3 | 8 |
| S3 | `java` ignored in `Uses` | D1 (4), D3 (1) | 2 | 5 |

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

### 5.2 The nearest mark

Each case starts from S0 and sets marks in `Uses` only.

| Case | Ignored | Kept | Dependencies kept | Dependencies | References |
|------|---------|------|-------------------|--------------|------------|
| M1 | `External Types` | — | D1, D3, D5 | 3 | 10 |
| M2 | `External Types` | `java.math` | D1, D2, D3, D5 | 4 | 14 |
| M3 | `External Types`, `BigDecimal` | `java` | D1, D3, D5 | 3 | 10 |
| M4 | — | `java` | all | 5 | 20 |

In M2 the nearest mark of `BigDecimal` is the kept mark on `java.math`, that
of `Logger` is the ignored mark on `External Types`. In M3 `BigDecimal`
carries a mark itself, which is nearer than the kept mark on `java`. M4 is
not in normal form: a kept mark without an ignored mark above it changes
nothing.

In edit mode, M2 shows `External Types` and `java` with a mixed checkbox,
`java.math` ticked and `org` unticked.

---

## 6. User interface

The mock-ups are in Appendix A and in the folder `mockups/`. Numbers and some
names in the mock-ups are illustrative. The existing design tokens (`--hg-*`)
and components (popover, context menu, chip, icon button) are used
throughout.

### 6.1 Where things go

```
┌──────────────────────────────────────────────────────────────────────────┐
│ DEPENDENCIES OF <selection>  ×                      [▽ kinds] [→|→] (?)  │
├──────────────────────────────────────────────────────────────────────────┤
│ Used by            [▽]   → Selection        [▽]   → Uses  [▽ 2 ignored]  │
│ tree                     tree                     tree                   │
├──────────────────────────────────────────────────────────────────────────┤
│ Incoming | Outgoing                                                      │
│ 113 dependencies · 301 references  [pick ×] [Kind: … ×] [Uses: … ×] Clear│
│ Source            Target             Kind                 References     │
└──────────────────────────────────────────────────────────────────────────┘
```

| Element | Place | Visible |
|---------|-------|---------|
| Kind button | panel header, left of the `Directions` group | always |
| Ignore button `▽` | right end of a column heading | on hover or focus of the column; always while the tree has ignored nodes |
| `Reset`, `Done` | right end of a column heading | while the tree is in edit mode |
| Search field | between column heading and tree | while the tree is in edit mode |
| Checkboxes | on the rows of a tree | while the tree is in edit mode |
| Filter chips, `Clear filters` | chip row of the list | while a filter is active |

![The Dependencies page with a kind filter and two ignored nodes in Uses](mockups/01-filters-active.png)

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

### 6.4 Ignore button

![A tree column at rest, on hover and with ignored nodes](mockups/03-tree-column-states.png)

Each of the three column headings has one button at its right end. It
replaces the filter button and the hidden button of revision 1.

| State of the tree | Appearance | Accessible name |
|-------------------|------------|-----------------|
| No ignored nodes | icon button, 24 × 24 px, funnel icon; `opacity: 0` until the column is hovered or contains the focus; always visible on a device without hover | `Ignore nodes in Used by` |
| Ignored nodes | pill with funnel icon, the text `n ignored` and, muted, `−d`; 12 px semibold (`−d` regular), text `--hg-state-selected-fg`, background `--hg-state-selected-bg`, height 24 px; always visible | `n ignored nodes in Used by, removing d dependencies` |
| Edit mode | not shown; `Reset` and `Done` take its place | — |

`n` is the number of ignored marks of the tree. Kept marks are not counted.
`d` is the number of dependencies the marks of the tree remove: the size of
the tree's set without its marks minus the size with them, every other
filter applied and no picks. For `Selection` it is the sum over the sets on
display. While `d` loads, the pill shows `n ignored` alone. The title of the
button is its accessible name followed by ` (/)`. A click
switches the tree into edit mode.

### 6.5 Edit mode

![A tree in edit mode](mockups/04-edit-mode.png)

```
→ Uses                     Reset     [Done]
┌ ▽ Find ──────────────────────────────────┐
▾ [-] External Types                    215
  ▾ [-] java                            119
        [ ] java.io                      22
        [ ] java.lang                    61
        [x] java.util                    36
  ▸ [x] org.objectweb.asm                58
  ▸ [x] dev.hardwood                      7
```

**Entering.** The ignore button, the context menu item `Ignore nodes…`
(§6.7), or the `/` key while the focus is inside the column. The search
field receives the focus.

**What the tree shows.** In edit mode the tree shows every node of its side,
the ignored ones included. The counts of `Used by` and `Uses` are computed
as if this tree had no marks; all other filters and the picks apply. An
ignored row therefore shows what ignoring it removes.

**Checkboxes.** Every row has a native checkbox, 14 px, between the chevron
and the node icon.

| Checkbox | Meaning | Condition |
|----------|---------|-----------|
| ticked | kept, with everything below | the node is kept and no mark lies below it |
| unticked | ignored, with everything below | the node is ignored and no mark lies below it |
| mixed | part of what lies below differs | a mark lies below the node |

Label and count of an unticked row are drawn in `--hg-fg-muted`.

**Toggling.** A click on the row or on the checkbox, or `Space` on the
focused checkbox, toggles the node.

| Before | After | Marks |
|--------|-------|-------|
| ticked | unticked | the marks below the node are removed; the node gets an ignored mark, unless its predecessors already make it ignored |
| unticked | ticked | the marks below the node are removed; the node gets a kept mark, unless its predecessors already leave it kept |
| mixed | ticked | as for unticked |

This keeps the normal form of §4.2. The chevron expands and collapses as
usual. Picking is suspended in a tree while it is in edit mode.

**Changes apply at once.** Every toggle updates the URL, the other trees,
the list and the chips. There is no apply step.

**Roots of the Selection tree.** Their checkboxes are disabled. A root shows
ticked or mixed.

**Reset.** A text button, `--hg-accent`. It removes every mark of the
tree. It is disabled while the tree has no marks.

**Done.** A button with the background `--hg-accent`, text
`--hg-accent-fg`, 12 px semibold, height 24 px. It leaves edit mode.

**Leaving.** `Done`, or `Esc` while the focus is inside the column and the
search field is empty. The event does not reach the handler that clears the
selection. The focus returns to the ignore button. Edit mode is not part of
the URL; a reload shows the tree outside edit mode. Each tree enters and
leaves edit mode on its own.

### 6.6 Search in edit mode

![Edit mode with a search term](mockups/05-edit-mode-search.png)

The search field is the text field of revision 1 with a different role
(§4.3).

| Property | Value |
|----------|-------|
| Height, border, icon, text | as implemented |
| Placeholder | `Find` |
| Accessible name | `Find in the Used by tree` (respectively `Selection`, `Uses`) |
| Clear button | shown while the field holds a term; accessible name `Clear the search` |
| Maximum length | 100 characters |

- Typing narrows the tree after a pause of 200 ms.
- Rows that do not match themselves but contain matches are expanded
  automatically, breadth first, until 25 rows have been expanded.
- In a visible label the matching part has the background `--hg-match-bg`.
- A predecessor that is shown only because it contains matches is drawn in
  `--hg-fg-muted`, unless it is already muted as an ignored row.
- The checkboxes work as without a term.
- `Esc` in a field that holds a term clears the term. `Enter` and `↓` move
  the focus to the first checkbox of the tree.
- When no node matches, the tree area shows `No node matches.`
- The term is discarded when the tree leaves edit mode.

### 6.7 Context menu

![The context menu with Ignore](mockups/06-context-menu.png)

| Order | Item | Hint | Shown in |
|-------|------|------|----------|
| 1 | `Select` (existing) | | `Selection` tree |
| 2 | `Expand all` (existing) | | all three |
| 3 | `Collapse all` (existing) | | all three |
| — | separator | | |
| 4 | `Ignore`, or `Keep` on a row that is ignored | | all three; disabled on a root of the `Selection` tree |
| 5 | `Ignore others` | | all three; disabled on a root of the `Selection` tree |
| 6 | `Ignore nodes…` | `/` | all three; not shown in edit mode |
| — | separator | | |
| 7 | `Copy` (existing) | | all three |

`Ignore` and `Keep` do what a toggle of the row does (§6.5). Outside edit
mode ignored rows are not visible, so the item reads `Ignore` there.
`Ignore others` ignores everything of the tree but the row and what lies
below it: it ignores the row's siblings and those of every row above it, up
to the top of the tree, as the tree shows them. A row it ignores that is the
pick, or holds it, drops the pick. `Ignore nodes…` switches the tree into
edit mode.

### 6.8 Chips

The chip row of the list shows the picks, then the kind chip, then the
ignore chips. Each chip is one button built like the pick chip, with the
title `Drop this filter`.

| Chip | Text | Shown on tab | A click |
|------|------|--------------|---------|
| Kind | `Kind: calls, instantiates` | both | sets the filter to every kind |
| Ignored, one ignored mark | `Uses: java ignored · 37 dependencies` | see below | removes every mark of that tree |
| Ignored, several | `Uses: 3 ignored · 37 dependencies` | see below | removes every mark of that tree |

- The kind chip is unchanged from revision 1.
- The ignore chip counts as the ignore button does, marks and removed
  dependencies (§6.4). With one ignored mark it shows the display text of
  that node.
- The chip of `Used by` appears on the `Incoming dependencies` tab, that of
  `Uses` on the `Outgoing dependencies` tab, that of `Selection` on both.

**Clear filters.** The text button `Clear filters` follows the last chip
while any filter parameter is set, on either tab. It resets all seven filter
parameters (§7) and leaves the picks.

### 6.9 The list under a kind filter

| Cell | Content |
|------|---------|
| `Kind` | the kinds of the dependency that are in the filter, with their counts |
| `References` | the filtered references |
| Row tooltip | as before, with the filtered references; when they are fewer than the weight, the line ends with ` (w in all kinds)` |

The count line above the list shows the size and the references of the
filtered set.

### 6.10 Empty states

![The empty state of the list](mockups/07-empty-state.png)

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
of the existing empty text.

### 6.11 Texts and tokens

Every text of §6 is given verbatim where it is introduced. The gestures
popover of the dependencies panel replaces the two rows about the tree
filter and `Hide` by these.

| Gesture | Text |
|---------|------|
| `Funnel in a heading, /` | `Tick the nodes to keep, untick the ones to ignore` |
| `Right-click › Ignore` | `Take a node and everything below it out` |
| `Funnel in the header` | `Choose the kinds of dependency` |

The token `--hg-match-bg` stays in use for the search. No token is added.

---

## 7. Page state and URL

Filters are part of the URL, like every other state of the page. A URL with
filters reproduces the page exactly.

| Parameter | Value | Absent means |
|-----------|-------|--------------|
| `dependency_kinds` | kind ids, comma-separated, in the order of §6.3 | every kind |
| `used_by_ignored_ids` | node ids, comma-separated | nothing ignored |
| `used_by_kept_ids` | node ids, comma-separated | no exception |
| `selection_ignored_ids` | node ids, comma-separated | nothing ignored |
| `selection_kept_ids` | node ids, comma-separated | no exception |
| `uses_ignored_ids` | node ids, comma-separated | nothing ignored |
| `uses_kept_ids` | node ids, comma-separated | no exception |

The parameters `used_by_filter`, `selection_filter`, `uses_filter` and the
three `*_hidden_ids` no longer exist. The page does not read them.

**Normalisation.**

- `dependency_kinds` is normalised as in revision 1.
- The marks of a tree are brought into the normal form of §4.2 once the
  paths of the marked nodes are known (§9.3). An id that the graph does not
  know is dropped then.
- A mark is kept even when the current sets do not contain the node. It
  takes effect when they do.

**Lifetime.**

| Event | Effect on the filter parameters |
|-------|----------------------------------|
| The selection changes | `selection_ignored_ids` and `selection_kept_ids` are removed. The other five stay. |
| The hierarchy view changes | The six mark parameters are removed. `dependency_kinds` stays. |
| The direction changes | Nothing. The marks of a column that is not shown stay set and take effect when it returns. |
| The `Structure` page is opened | The parameters are not carried over. |

**History.** A toggle in edit mode and `Reset` replace the current
history entry. `Ignore` from the context menu, a click on a chip and
`Clear filters` behave as a pick does.

---

## 8. Server contract

Filtering happens on the server. The list is paged on the server and the
tree counts are computed there, so a client-side filter could not produce
consistent numbers.

### 8.1 Schema

`DependencyFilter` changes. Everything else of revision 1 stays:
`filter` on `filteredDependencies`, `kindCounts`, `dependencyKinds`,
`kinds` on `orderedAdjacencyMatrix` and `matchingDescendantIds`.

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
  "Node ids whose subtrees are ignored on the source side."
  ignoredSourceIds: [ID!]            # renamed from hiddenSourceIds
  "Node ids whose subtrees are kept on the source side, below an ignored node."
  keptSourceIds: [ID!]               # added
  "Node ids whose subtrees are ignored on the target side."
  ignoredTargetIds: [ID!]            # renamed from hiddenTargetIds
  "Node ids whose subtrees are kept on the target side, below an ignored node."
  keptTargetIds: [ID!]               # added
}
```

### 8.2 Semantics

**Ignored and kept ids.** For the endpoint of a dependency on one side, the
server looks at the endpoint and then at its predecessors, nearest first.
The first node whose id is in the ignored or in the kept list of that side
decides: in the ignored list, the dependency is removed; in the kept list,
or when no node is in either list, the endpoint passes. This is the rule of
§4.2; §5.2 gives four cases.

The server applies the rule to any two lists. It does not require the
normal form.

**Everything else.** The semantics of `kinds`, `sourceText`, `targetText`,
of the fields of `FilteredDependencies` under a filter, of `kindCounts`,
`dependencyKinds`, `orderedAdjacencyMatrix(kinds:)` and
`matchingDescendantIds` are those of revision 1 and of the descriptions in
the schema.

### 8.3 Edge cases

| Situation | Effect |
|-----------|--------|
| The same id is in the ignored and in the kept list of a side | the id counts as ignored |
| A kept id has no ignored id among its predecessors | no effect |
| An id is unknown, or lies outside the set | no effect |
| Both lists of a side are absent or empty | no constraint on that side |

The edge cases of revision 1 for `kinds` and the two texts stay.

### 8.4 Obligations

- Rewrite the descriptions of the changed and added input fields in the
  schema. The schema is also read by agents that query Hierograph directly.
- Cover the nearest-mark rule with tests on the fixture of §5 (§12.1).
- Update the component specifications in the `spec/` folders of the modules
  that change, following `Hierograph — Writing Specifications`. A
  specification describes the present state only; it does not mention hidden
  nodes or the text filter.

---

## 9. Client implementation

Names in this section are suggestions. Follow the conventions of the code.

### 9.1 State

```ts
type TreeSide = 'used_by' | 'selection' | 'uses';

interface TreeMarks {
  ignoredIds: string[];   // [] = nothing ignored
  keptIds: string[];      // exceptions below ignored nodes
}

interface DependencyFilters {
  kinds: string[] | null;               // null = every kind
  trees: Record<TreeSide, TreeMarks>;
}
```

The hook of revision 1 reads the seven parameters of §7 into this shape. Its
setters become `setKinds`, `toggle(side, node, path)`, `resetMarks(side)` and
`clearAll`. Edit mode and the search term are component state of a column.

### 9.2 From page state to server filter

```ts
interface EditView { side: TreeSide; term: string }

function toServerFilter(
  f: DependencyFilters,
  set: 'incoming' | 'outgoing',
  edit?: EditView,           // only for the request that feeds a tree in edit mode
) {
  const sourceSide = set === 'incoming' ? 'used_by' : 'selection';
  const targetSide = set === 'incoming' ? 'selection' : 'uses';
  const marks = (side: TreeSide) =>
    edit?.side === side ? { ignoredIds: [], keptIds: [] } : f.trees[side];
  const term = (side: TreeSide) =>
    edit?.side === side && edit.term ? edit.term : null;
  const filter = {
    kinds: f.kinds,
    sourceText: term(sourceSide),
    targetText: term(targetSide),
    ignoredSourceIds: marks(sourceSide).ignoredIds,
    keptSourceIds: marks(sourceSide).keptIds,
    ignoredTargetIds: marks(targetSide).ignoredIds,
    keptTargetIds: marks(targetSide).keptIds,
  };
  return isInactive(filter) ? null : filter;   // null: no kinds, no text, no ids
}
```

Without `edit` the function never sets a text. When every field is inactive
it returns `null`, and the request is the same as it is without filters.

### 9.3 Marks

The client needs, for every marked node, its name and its path.

```graphql
query IgnoreMarks($view: String, $ids: [ID!]!) {
  hierarchicalGraph(view: $view) {
    nodes(ids: $ids) {
      nodes { id text type displayText predecessors(compact: true) { id } }
    }
  }
}
```

`IgnoreMarks` replaces the query that named the hidden nodes. Its result
feeds three functions. A path is the list of the ids of a node's
predecessors, nearest first.

```ts
type State = 'kept' | 'ignored';

// The state a node gets from its predecessors alone.
function inherited(path: string[], marks: Map<string, State>): State {
  for (const id of path) {
    const mark = marks.get(id);
    if (mark) return mark;
  }
  return 'kept';
}

// What the checkbox of a row shows.
function checkbox(node: string, path: string[], marks: Map<string, State>,
                  pathOf: (id: string) => string[]): State | 'mixed' {
  for (const id of marks.keys()) {
    if (pathOf(id).includes(node)) return 'mixed';
  }
  return marks.get(node) ?? inherited(path, marks);
}

// The marks after the user toggles a row.
function toggle(node: string, path: string[], marks: Map<string, State>,
                pathOf: (id: string) => string[]): Map<string, State> {
  const target: State =
    checkbox(node, path, marks, pathOf) === 'kept' ? 'ignored' : 'kept';
  const next = new Map(
    [...marks].filter(([id]) => id !== node && !pathOf(id).includes(node)),
  );
  if (inherited(path, next) !== target) next.set(node, target);
  return next;
}
```

- The path of a row that is on screen is known from the tree. The paths of
  marks whose rows are not loaded come from `IgnoreMarks`.
- Ids are those of the rows as `children(compact: true)` returns them. For a
  folded package chain that is the deepest package of the chain, so a mark
  never covers more than the row showed.
- Until `IgnoreMarks` has answered, the page sends the marks to the server as
  they stand in the URL and shows no checkbox states.

### 9.4 Queries

**The rule.** Every query of the page that reads a dependency set passes
the filter of that set.

| Query | Change against revision 1 |
|-------|---------------------------|
| `DependencySetPage` | the filter carries the four mark lists; it never carries a text |
| `DependencySetChildren` | as above for a tree outside edit mode; for a tree in edit mode the filter comes from `toServerFilter(f, set, edit)` |
| `DependencyKindCounts`, `DependencyEmptyHint` | the filter carries the four mark lists |
| `SelectionMatches` | sent only while the `Selection` tree is in edit mode with a term |
| `IgnoreMarks` | replaces the query for the hidden nodes (§9.3) |
| `IgnoredDependencies` | per tree with ignored marks: the size of its sets with and without its marks, for `d` (§6.4) |
| `HierarchyArcs`, `DependencyKinds`, `DependencySet`, `HierarchyTreeChildren` | unchanged |

- A tree in edit mode has its own query key, which includes the term. The
  other trees and the list keep theirs.
- While a request is pending, the previous result stays on screen.
- Regenerate the typed GraphQL documents.

### 9.5 Trees

**Outside edit mode.** `Used by` and `Uses` show what the server returns
under the full filter. The `Selection` tree is built from the hierarchy; the
client leaves out every row whose `checkbox` state is `ignored`.

**In edit mode.** `Used by` and `Uses` show what the server returns for the
edit filter of §9.2. The `Selection` tree shows every row. Each row renders
its checkbox from `checkbox(...)`. With a search term the narrowing,
automatic expansion and marking of revision 1 apply, driven by the edit
filter for `Used by` and `Uses` and by `SelectionMatches` for `Selection`.

### 9.6 What to remove

| Remove | Because |
|--------|---------|
| the parameters `*_filter` and `*_hidden_ids`, their parsing and lifetime rules | replaced (§7) |
| the text of a tree in `toServerFilter` outside edit mode | the search does not constrain |
| the text chips and the hidden chips | replaced by the ignore chip |
| the hidden button and the hidden popover | replaced by the ignore button and edit mode |
| the filter button as a separate control | merged into the ignore button |
| the context menu items `Hide` and `Filter this tree…` | replaced (§6.7) |
| the tree empty text for a text filter | replaced by `No node matches.` in edit mode |
| tests of the removed behaviour | — |

### 9.7 Components

| Component | Notes |
|-----------|-------|
| `IgnoreButton` | funnel or `n ignored`; one per column |
| edit mode of a tree column | `Reset`, `Done`, search field, checkbox per row |
| search field | the text field of revision 1 with the new name, placeholder and role |
| ignore chip | the chip component with the title `Drop this filter` |
| context menu items | `Ignore` / `Keep`, `Ignore nodes…` |
| kind button and popover, list cells, empty states | unchanged |

---

## 10. Accessibility and keyboard

| Control | Requirement |
|---------|-------------|
| Ignore button | a `button` with the accessible name of §6.4; hidden with `opacity`, never with `display: none`, so that `Tab` reaches it and makes it visible |
| Checkbox | a native `input type="checkbox"`; the mixed state is set through its `indeterminate` property; its accessible name is the display text of the node |
| Row in edit mode | the row is the `label` of its checkbox, so a click anywhere on the row toggles it |
| Disabled checkbox | the roots of the `Selection` tree carry `disabled` and the title `The selection itself cannot be ignored` |
| `Reset`, `Done` | `button` elements; `Reset` carries `disabled` while the tree has no marks |
| Search field | an `input` with the accessible name of §6.6 |
| Ignore chip | accessible name `Reset the ignored nodes of Uses` (respectively `Used by`, `Selection`) |
| Count line | an `aria-live="polite"` region, so that a toggle announces the new counts |
| Targets | every added control is at least 24 × 24 px; a row in edit mode is 24 px high |

**Keys.**

| Key | Where | Effect |
|-----|-------|--------|
| `/` | focus inside a tree column | enters edit mode and moves the focus to the search field |
| `Tab`, `Shift+Tab` | edit mode | move through search field, chevrons and checkboxes |
| `Space` | a checkbox | toggles the node |
| `Enter`, `↓` | search field | move the focus to the first checkbox |
| `Esc` | search field with a term | clears the term |
| `Esc` | elsewhere in a column in edit mode | leaves edit mode |

The `/` key is ignored while the focus is in a text input.

Edit mode makes ignoring fully operable by keyboard. The context menu item
`Ignore` stays a pointer shortcut.

---

## 11. Work packages

Each package leaves the application in a working state.

| WP | Title | Depends on | Content |
|----|-------|------------|---------|
| R1 | Server: marks | — | rename the two hidden fields; add the two kept fields; nearest-mark rule (§8.2); edge cases (§8.3); tests §12.1 |
| R2 | Client: state and URL | R1 | the six mark parameters and their lifetime (§7); `toServerFilter` (§9.2); `IgnoreMarks` and the three functions (§9.3); ignore chip; removal of the text and hidden parameters and chips |
| R3 | Client: ignore button and edit mode | R2 | ignore button (§6.4); edit mode with checkboxes, `Reset`, `Done` (§6.5); edit filter for the tree; removal of the hidden button and popover |
| R4 | Client: search and context menu | R3 | search field inside edit mode (§6.6); context menu items (§6.7); gestures popover rows (§6.11); the rest of §9.6 |
| R5 | Specifications | R1–R4 | component specifications of the changed modules |

---

## 12. Acceptance tests

### 12.1 Server, on the fixture of §5

Build a graph with the module, packages, types and dependencies of §5 and
select `com.example.billing`. `<x>` stands for the id of node `x`.

| # | Request on the outgoing set | Expected |
|---|------------------------------|----------|
| A1 | no filter | `size` 5, `references` 20 |
| A2 | `kinds: [calls, instantiates]` | `size` 4, `references` 13; D5 is not in the page |
| A3 | A2 plus `ignoredSourceIds: [<Ledger>]` | `size` 3, `references` 8 |
| A4 | A3 plus `ignoredTargetIds: [<java>]` | `size` 2, `references` 5 |
| A5 | A4, `filteredChildrenWithCounts` at the root, target side | one child `billing-core` with `dependencies` 2, `references` 5 |
| A6 | A4 with `kinds: null`, `kindCounts` | `calls 4`, `has_type 2`, `instantiates 1`, `parameter_type 2` |
| A7 | `ignoredTargetIds: [<External Types>]` | `size` 3, `references` 10 (case M1) |
| A8 | A7 plus `keptTargetIds: [<java.math>]` | `size` 4, `references` 14 (case M2) |
| A9 | `ignoredTargetIds: [<External Types>, <BigDecimal>]`, `keptTargetIds: [<java>]` | `size` 3, `references` 10 (case M3) |
| A10 | `keptTargetIds: [<java>]` alone | `size` 5, `references` 20 (case M4) |
| A11 | `ignoredTargetIds: [<java>]`, `keptTargetIds: [<java>]` | `size` 4, `references` 16: the id counts as ignored |
| A12 | `ignoredTargetIds: [<Money>]` | `size` 2, `references` 10: a type can be ignored |
| A13 | `ignoredTargetIds` with an unknown id | the same result as A1 |
| A14 | `sourceText: "INVOICE"` | `size` 3, `references` 13: the texts work as before |
| A15 | `kinds: []` | `size` 0 |

The tests of revision 1 for `matchingDescendantIds`, `dependencyKinds` and
`orderedAdjacencyMatrix(kinds:)` stay as they are.

### 12.2 Server, invariants on any graph

1. **Neutral filter.** A filter with every field absent returns the same
   `size`, `references` and pages as no filter.
2. **Kinds partition references.** The sum of `references` over the
   single-kind filters of all kinds equals `references` without a filter.
3. **Kind counts add up.** The sum of `kindCounts` equals `references`.
4. **Monotony.** Adding an ignored id never increases `size` or
   `references`. Adding a kept id never decreases them.
5. **Children add up.** At every level the sums of `dependencies` and of
   `references` over `filteredChildrenWithCounts` equal those of the parent.
6. **Kept alone is neutral.** A filter that has kept ids and no ignored ids
   returns the same result as no filter.
7. **Ignore and keep cancel.** Ignoring a module or a package and keeping
   each of its children returns the same result as no filter.

### 12.3 Client, unit tests of §9.3

| # | Marks before | Action | Marks after |
|---|--------------|--------|-------------|
| T1 | none | toggle `java` | ignored `java` |
| T2 | ignored `java` | toggle `java.util` | ignored `java`, kept `java.util` |
| T3 | ignored `java`, kept `java.util` | toggle `java` (mixed) | none |
| T4 | ignored `java.io`, ignored `java.lang` | toggle `java` (mixed) | none |
| T5 | ignored `External Types`, kept `java` | toggle `java.util` | ignored `External Types`, kept `java`, ignored `java.util` |
| T6 | ignored `External Types`, kept `java`, ignored `java.util` | toggle `External Types` (mixed) | none |
| T7 | ignored `java` | toggle `java` | none |
| T8 | ignored `External Types` | toggle `java`, then toggle `java` again | ignored `External Types`, kept `java`; then ignored `External Types` |

In T2 the checkbox of `java` is mixed, that of `java.util` ticked, that of
`java.io` unticked.

### 12.4 User interface

Run these on any loaded graph with a selection that has incoming and
outgoing dependencies.

| # | Steps | Expected |
|---|-------|----------|
| U1 | Open the page without filter parameters | The kind button is the only filter control; requests carry no `filter` |
| U2 | Hover the `Uses` heading, click the funnel | The tree shows checkboxes, all ticked; `Reset` is disabled; the search field has the focus |
| U3 | Untick a package | Its row turns muted; its predecessors show mixed; the list, the count line and the chip row change at once; the URL holds `uses_ignored_ids` |
| U4 | Expand the ignored package, tick one child | The package shows mixed; the URL holds the child in `uses_kept_ids`; the child's dependencies are back in the list |
| U5 | Click `Done` | The checkboxes disappear; the ignored rows are gone, the kept child and its path are shown; the heading shows `1 ignored` |
| U6 | Sum the top-level counts of `Uses` | The sum equals the dependency count of the `Outgoing dependencies` tab |
| U7 | Click `1 ignored`, type a package name in the search field | The tree narrows to the matching branches, expanded to the matches, with the term marked; list and counts outside the tree do not change |
| U8 | Press `Esc` twice | The first press clears the term, the second leaves edit mode; the selection stays |
| U9 | Right-click a node in `Uses` outside edit mode, choose `Ignore` | The node disappears; the count in the heading rises |
| U10 | Click the chip `Uses: … ignored` | Every mark of `Uses` is gone; the heading shows the funnel on hover only |
| U11 | Ignore a node that is the current pick | The pick is dropped together with its chip |
| U12 | With marks in `Uses` and `Selection`, select another hierarchy node | The `Uses` marks stay; the `Selection` marks are gone |
| U13 | Switch the hierarchy view | All mark parameters are gone; `dependency_kinds` stays |
| U14 | In edit mode of `Selection`, look at the root | Its checkbox is disabled |
| U15 | Reload the page with marks in the URL | The same nodes are ignored; no tree is in edit mode |
| U16 | Open a URL with `uses_filter` or `uses_hidden_ids` | The parameters have no effect |
| U17 | Use the keyboard only: `Tab` to the ignore button, `Enter`, `Tab` to a checkbox, `Space`, `Esc` | A node is ignored and edit mode is left |
| U18 | Click `Clear filters` | All seven parameters are gone; the picks remain |

The tests of revision 1 for the kind filter stay as they are.

---

## 13. Decisions taken

These decisions shape the document. Each can be reversed by the owner before
the work starts.

| # | Decision | Alternative | Reason |
|---|----------|-------------|--------|
| 1 | Nodes are ignored through a checkbox tree, per tree. | A name pattern; one ignore list for the page. | The task is a decision about nodes. The owner chose per tree. |
| 2 | Checkboxes appear in an edit mode. | Checkboxes on every row at all times. | Three trees full of checkboxes would break "zero pixels when inactive". |
| 3 | A kept node can be an exception below an ignored node. | Ignored nodes only. | "Ignore `java`, keep `java.util`" is what a checkbox tree invites; two sets with the nearest-mark rule store it compactly and stay correct when the graph grows. |
| 4 | Outside edit mode an ignored node is not shown. | Show it struck through. | Ignoring is for removing noise; the heading count and the chip keep it findable. |
| 5 | In edit mode the counts of a tree ignore that tree's marks. | Show filtered counts. | An ignored row would otherwise show nothing, and the user could not judge what it removes. |
| 6 | The search narrows the display only and is not part of the URL. | Keep the text filter as a constraint. | The owner found the name filter a poor fit; finding a node is still needed in a large tree. |
| 7 | A click on a mixed checkbox ticks it. | It unticks it. | It is the behaviour of most checkbox trees, and it is the safe direction: nothing disappears. |
| 8 | Changes in edit mode apply at once. | An apply step. | The kind popover works the same way; the effect is visible while deciding. |
| 9 | The heading counts the ignored marks and the dependencies they remove. | Count every node below an ignored mark. | The marks are what the user set; the removed dependencies show the effect in the unit of the page. A node count would be ambiguous (packages, types, folded chains) and says little: many types may carry few dependencies. |
| 10 | `hidden` is renamed to `ignored` in the URL and in the schema. | Keep the names of revision 1. | One term for one concept; nothing has been released with the old names. |
| 11 | Filtering runs on the server. | Client-side filtering. | Paging and counts are computed on the server. |
| 12 | The kind filter and the marks of `Used by` and `Uses` survive a new selection; those of `Selection` do not. | Clear everything on a new selection. | Noise removal is meant to last; marks in `Selection` name content of one selection. |
| 13 | The arcs follow the kind filter only. | Arcs ignore filters, or follow all of them. | An arc to a row that `Used by` no longer lists would contradict the panel; ignored nodes are local to a tree. |

---

## 14. Boundaries

| Not in this work | Where it belongs |
|------------------|------------------|
| Ignoring by pattern (`*Test`, `*.internal.*`) | a later action on the search results; it has to settle whether it stores ids or a rule |
| Saved or named sets of ignored nodes | a later feature on top of the URL parameters; a hierarchy view covers the permanent case |
| Filters on the `Structure` page | a separate design; the server filter is reusable |
| A filter field for the hierarchy tree | a separate design |
| Filters by node type or by minimum weight | later fields of `DependencyFilter` |
| Arrow-key navigation between the rows of the dependency trees | a separate piece of work |
| Changes to hierarchy views and their excluded nodes | the view documents |

Keeping these out keeps the feature to two concepts, the kind filter and
the ignored nodes, and one server argument.

---

## Appendix A: Mock-ups

Each mock-up exists as an image and as a standalone HTML file with the exact
styles. The HTML files load IBM Plex from Google Fonts.

| # | Shows | Image | HTML |
|---|-------|-------|------|
| 1 | The page with a kind filter and two ignored nodes in `Uses`, outside edit mode | `mockups/01-filters-active.png` | `mockups/01-filters-active.html` |
| 2 | The kind popover | `mockups/02-kind-popover.png` | `mockups/02-kind-popover.html` |
| 3 | A tree column at rest, on hover, with ignored nodes | `mockups/03-tree-column-states.png` | `mockups/03-tree-column-states.html` |
| 4 | The `Uses` tree in edit mode | `mockups/04-edit-mode.png` | `mockups/04-edit-mode.html` |
| 5 | Edit mode with a search term | `mockups/05-edit-mode-search.png` | `mockups/05-edit-mode-search.html` |
| 6 | The context menu with `Ignore` and `Ignore nodes…` | `mockups/06-context-menu.png` | `mockups/06-context-menu.html` |
| 7 | The empty state of the list | `mockups/07-empty-state.png` | `mockups/07-empty-state.html` |

Mock-ups 1 and 4 show the same state. The marks are: ignored `java` and
`kotlin.jvm.internal`, kept `java.util`. Outside edit mode `java` shows 36,
the count of `java.util`; in edit mode it shows 119.

**Where the mock-ups simplify.**

- Numbers are illustrative.
- The hierarchy arcs and the node icons are not drawn.
- The direction icons and tree chevrons are text glyphs, not the icons of
  the application.
- The checkboxes are drawn; the application uses native checkboxes.
- Mock-up 2 lists 15 kinds; the graph inspected has 16.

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

### B.8 Revision 1 in the running application

The development UI and the server implement revision 1.

| Part | Observation |
|------|-------------|
| `DependencyFilter` | `kinds`, `sourceText`, `targetText`, `hiddenSourceIds`, `hiddenTargetIds`, each with a description |
| Added fields | `HierarchicalGraph.dependencyKinds`, `FilteredDependencies.kindCounts`, `NodeSet.matchingDescendantIds(text, includePredecessors)`, `NodeSet.orderedAdjacencyMatrix(kinds)` |
| Kinds | the graph reports 16 kind ids; the kind button reads `2 of 16` |
| URL | `dependency_kinds`, `uses_filter`, `uses_hidden_ids` and their counterparts take effect as specified |
| Column | `section[aria-label="Uses"]` with the class `group/column`; its heading row holds the `h3` and the buttons |
| Filter button | `button[aria-label="Filter the Uses tree"]`, title `Filter the Uses tree (/)`, `opacity-0` with `group-hover/column:opacity-100` and `group-focus-within/column:opacity-100` |
| Hidden button | `button[aria-label="1 hidden node in Uses"]`, a popover trigger |
| Text field | `input[aria-label="Filter the Uses tree"]` with the placeholder `Filter` and `maxlength="100"`, followed by `button[aria-label="Clear the Uses filter"]` |
| Chips | `Drop the kind filter`, `Drop the Uses filter “asm”`, `Show the hidden node java in Uses`, then `Clear filters` |
| Kind button | `button[aria-label^="Dependency kinds"]` with `aria-haspopup="dialog"` |

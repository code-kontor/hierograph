# Design: the hierarchy tree on the structure screen

The structure screen gets the start screen's hierarchy tree beside its
levelized map. **The map follows the tree's selection**: it opens down to the
selected node and selects its box, so its uses and users are traced at once.
The map's **root**, the node whose structure it shows instead of the whole
hierarchy view, is chosen from a menu.

Status: implemented. The sections under "Later" are not part of it.

## Why

- The tree is where you navigate; the map shows where the selected node
  sits in the levels and what it is coupled to. A click in the tree should
  show that, without opening the map by hand.
- The selection means the same on both screens and goes along a screen
  switch: on Dependencies "the dependencies of this node", on Structure
  "this node in the levels, with its uses and users".
- The map is built per container already: a container's children in rows by
  level, its rows loaded when it is opened (`StructureLevel`). Starting at any
  node is loading from that node instead of the view's root; the server needs
  no change. A root keeps a large map as big as the question.

## The selection

The tree's selection (`selected_ids`, `selected_cycle_ids`) and the map's box
(`selected_id`) are kept in step:

| The tree selects                 | The map                                                                 |
| -------------------------------- | ----------------------------------------------------------------------- |
| one node                         | opens the containers down to it and selects its box                     |
| several nodes (⌘-click)          | opens down to all of them and selects the last one's box                |
| a cycle bar                      | opens down to the members' parent, so the tangle shows; no box selected |
| nothing (Escape, a click beside) | clears the box and its pin                                              |

- **The other way round**: a box selected on the map (a click, Enter, a menu)
  is selected in the tree, opened down to it; a cleared box clears the tree's
  selection.
- **A pinned box stays**: the map doesn't follow a new selection in the tree
  while its box is pinned; clearing the selection still clears and unpins it.
- **Outside the root**: a node the root doesn't hold moves the root up to the
  lowest node that holds both (the whole map at the top).
- The map follows each selection once (`followSelection` in `mapRoot.ts`):
  what the user closes again stays closed. Opening the map down to a node
  opens the tree down to it as well (one set of open nodes, see "Params"). A box from a link
  (`structure_map_link`'s `selected_id`) stays as long as the tree has no
  selection.

## The root

`root_id`, a container, or `root_cycle_ids`, a cycle's members; without
either, the view's root: the map as before, so existing links keep working.

| Chosen from                                                | The map's root                                    |
| ---------------------------------------------------------- | ------------------------------------------------- |
| a container's row in the tree, "Show the structure inside" | that container                                    |
| a container's box on the map, "Show the structure inside"  | that container                                    |
| a cycle bar's menu in the tree, "Show only this cycle"     | the cycle alone: the tangle's members in its rows |
| a step of the breadcrumb                                   | that node; the first step the whole map           |

- **A cycle needs no server change.** Its parent's `levelization.tangles`
  already lays the members out in rows; the map draws that tangle on its own,
  from the parent's level data.
- **The breadcrumb.** The map's title bar shows the path from the view's root
  to the root (`Structure › hierograph-server › io.hierograph.server`).
- Choosing a root is a place: it pushes a history entry, so Back returns to
  the root before. Opening and selecting replace it.
- A `root_id` that names a type roots the map at its package.

### What happens to the map's state on a new root

- **Open containers** (`expanded_ids`, the tree's too) are kept. Ids outside the root are
  ignored, as unknown ids are, so going down and back up again finds the map
  as it was.
- **The box** (`selected_id`) stays; outside the root it isn't drawn.
- **Given dependencies** (`dependency_ids`) are drawn where both ends lie inside
  the root; one with an end outside it isn't (`placeGiven`'s reason
  `outside`). `structure_map_link` is unchanged: its links carry no root, so
  they open on the view's root.

## Layout

As on the start screen: on a wide screen the tree on the left, the map on the
right, the split moved by the user and remembered by the browser; the tree
collapses to a rail (its button, dragging the splitter to the edge or
double-clicking it), kept in the URL as `hierarchy_collapsed`. On a narrow
screen the tree above the map.

## Params

| Param                                | Owner      | Change                                               |
| ------------------------------------ | ---------- | ---------------------------------------------------- |
| `selected_ids`, `selected_cycle_ids` | the tree   | new on `/structure`; carried between the two screens |
| `root_id`, `root_cycle_ids`          | the map    | new: the map's root                                  |
| `expanded_ids`                       | both       | the tree's and the map's open nodes, one set         |
| `selected_id`, `selection_pinned`    | the map    | unchanged                                            |
| `hierarchy_collapsed`                | the layout | new on `/structure`                                  |

**The tree and the map open the same nodes.** Both read and write
`expanded_ids`: a node expanded or collapsed in one is in the other, "Expand
all" on the map opens the tree too, and a link from the agent
(`structure_map_link`) opens both. Ids above the map's root open rows in the
tree only; the map ignores them.

**Carrying the selection between screens.** The frame remembers each screen's
params per hierarchy view and restores them when the screen is chosen again.
`selected_ids` and `selected_cycle_ids` instead go with the switch: the frame
takes them from the screen being left. A `Screen` names such params
(`sharedParams`), as it names those kept on a view change, and the params it
derives from them (`dependsOnShared`): when a switch brings another
selection, those are dropped (`switchParams` in `frame/screens.ts`). On
`/structure` these are the box and its pin; the map then follows the new
selection.

## Code

Screens never import each other, so what both screens use moves out of
`start` into a new vertical, **`hierarchy`**:

- `HierarchyTree` and what it needs (`TreeArcs`, the tree's queries, the
  selection params and `useSelectedIds` in `selection.ts`). The tree takes
  the screen's params a new selection clears
  and the screen's items in its rows' and cycle bars' menus (`TreeMenu`) as
  props. Its arcs follow the start screen's direction view and kind
  filter through a context (`ArcSettings`); without one, both directions and
  all kinds;
- the wide layout with the collapsible tree and its rail, as a component that
  takes the screen's content (`HierarchyLayout`).

`start` and `structure` import `hierarchy`; `hierarchy` imports `frame`,
`graphql` and `design-system`. The new edges go into `eslint.config.js` and
`docs/architecture.md`.

The map takes its root as a prop: `StructureMap` starts at the root's level
query instead of `StructureRoot`'s, or, for a cycle, at the tangle of its
parent's level. The root comes from the root's path, and what the map opens
and selects for the tree's selection from the selected nodes' paths
(`StructureNodePath`: the node and its folded ancestors), both worked out in
`mapRoot.ts` (`resolveRoot`, `followSelection`).

## Tests

- What the map opens and selects for each kind of selection, in and outside
  the root (`followSelection`, unit-tested), and in the screen: a URL, a
  click in the tree, a click on the map selecting in the tree.
- The root from each place: the tree's row and cycle-bar menus, the box
  menu, the breadcrumb; a root's map, a cycle's tangle.
- A pinned box stays; clearing the selection clears and unpins it.
- The selection goes along a screen switch (`switchParams`, unit-tested).
- Given dependencies with an end outside the root aren't drawn.
- The start screen's tests run unchanged against the moved tree.

## Later

- **Levelize a set of siblings** against each other: a narrowed view of their
  parent. Needs the levelization of a subset of a node's children on the
  server.
- **What is outside the root**: who outside it uses it, and what outside it it
  uses, as a row above and below the map.
- **`structure_map_link` with a root** (`rootId`), so the agent links to "the
  structure inside package X".

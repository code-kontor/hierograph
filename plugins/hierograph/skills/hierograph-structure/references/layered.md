# Layered graph rendering — one self-contained interactive HTML page

You arrive here with the node set and the `pairwise_dependencies` edge list
already in hand (SKILL.md steps 1–2). This reference turns those weighted directed
edges into one HTML file — no build step, no server — that draws the dependency
graph in horizontal levels: level 0 at the bottom holds everything that depends on
nothing else, and every arrow points downward. That single property is what makes
the picture readable: a reader sees layering violations and hub modules without
tracing individual lines. The page carries its data inline, so it can be
committed, emailed, or opened from disk years later and still work.

Paths below are relative to this skill's directory; write intermediate JSON to a
scratchpad, not the project tree.

Contents: [Input file](#1-write-the-input-file) · [Pinning a group onto one
layer](#pinning-a-group-onto-one-layer) · [Build](#2-build) · [Check and hand
over](#3-check-it-then-hand-it-over) · [What the reader gets](#what-the-reader-gets)
· [Encoding decisions](#encoding-decisions-worth-keeping) · [Things that
bite](#things-that-bite)

## 1. Write the input file

Weight should mean "how much" (reference count from the edge list), not "how many
files".

```json
{
  "title":    "Hierograph module dependencies",
  "project":  "Hierograph 0.2.0-SNAPSHOT",
  "scanned":  "2026-11-07",
  "source":   "hierograph MCP (pairwise_dependencies)",
  "unit":     "modules",
  "nodes":    {"23815330338705": "hierarchicalgraph.core.model",
               "5968189658062704": {"name": "hierarchicalgraph.core.model (test)", "is_test": true}},
  "edges":    [[5968189658062704, 23815330338705, 20]],
  "total":    156,
  "omitted":  ["legacy-tools", "sandbox"]
}
```

A `nodes` entry maps a node id to its name, or to an object with `name` and
`is_test`. The `nodes` map of the `pairwise_dependencies` response has that shape
already, so pass its entries as they are. Everything above `nodes` and `edges` is
optional — the page falls back to sensible wording.

**Say how complete the node set is.** `total` is the size of the set the nodes come
from — all top-level modules from `graph_overview`, without "External Types", or
all children of the scope — and `omitted` names every member you left out, with the
user's permission (SKILL.md step 1). When the nodes are fewer than `total`, the
subtitle reads "7 of 9 modules; omitted: legacy-tools, sandbox", so a partial graph
never passes for the whole system. Always give `total`; `make_data.py` warns when
nodes plus `omitted` don't add up to it.

**Test nodes** get a dashed outline and can be hidden on the page. Hierograph marks
a module of compiled tests with `is_test: true`, in `graph_overview`'s `hierarchy`
and in every `nodes` map, and names it `<module> (test)`; `make_data.py` marks those
nodes without further input. Add `"test_patterns"` (plain substrings matched against
the name) only for **main** modules that exist for tests, such as
`["-test-support", "uat-"]`, and name them to the user — a pattern also catches
modules it wasn't meant for.

### Pinning a group onto one layer

To assert that a set of nodes belongs on a single band — an API layer, a
persistence layer, a set of facades — add:

```json
"pin_groups": [
  {"name": "Libs", "names": ["object-mapper", "processing"]},
  {"name": "API",  "patterns": ["-api"]}
]
```

A group matches by `names` (exact) or `patterns` (substring), and **the first
group in the list wins**, so order is precedence. Use `names` when membership
comes from something the name does not encode — a source folder, an owning team —
because a substring pattern would quietly capture the wrong modules. Resolve the
folder to a module list yourself before writing the input; `libs/rd30-api` looks
like an API module and is not one.

Members are contracted to one node before levels are assigned, which forces them
onto one band while keeping everything else packed as tightly around them as the
edges allow. The page draws the group as one block: its members sit side by side
inside a box labelled with the group's name, and the block moves as a unit when
the layout orders the band. A placed group (`place`, below) owns its band and
also names it.

`span` keeps the group together without flattening it: members stay on the
levels their dependencies give them, and the box stretches over every level from
the lowest to the highest member — `{"name": "Graphstore", "names": [...], "span":
true}`. The layout reserves one column for the group on each of those levels, so
no outsider lands inside the box, including on a spanned level that has no member.
Use it when the group is a unit but has its own internal layering, such as a core
module and an extension built on it. `place` does not apply to a spanning group:
the script stops with an error rather than ignore it. To raise a spanning group,
use `min_level` (below).

**Boxes from a view.** When the grouping is a hierograph view, take the boxes from
it: map each group's path to its members' node ids under `view_groups`
(`references/views.md` shows how to collect them). Each becomes a spanning group,
exactly as below, and membership comes from the view the server applied rather than
from a list you assembled:

```json
"view_groups": {
  "core-container": [7802159431405318, 23815330338705],
  "web": [5968189658062703, 1146938817291530]
}
```

Prefer this whenever a view exists or can be defined: the same document then
drives the group-level DSM, the boxes and every other tool, and the server's report
says what it could not apply.

Without a view, to box multi-modules, list them under `aggregator_groups`, mapping each
multi-module's name to its member modules (exact node names):

```json
"aggregator_groups": {
  "hierograph-server": ["io.hierograph.server", "io.hierograph.server.graphql",
                        "io.hierograph.server.graphservice", "io.hierograph.server.mapping"],
  "hierograph-graphstore": ["io.hierograph.graphstore.jvm.archive", "io.hierograph.graphstore.jvm.facts",
                            "io.hierograph.graphstore.jvm.scanner", "io.hierograph.graphstore.jvm.store"]
}
```

Each becomes a spanning group. Take the membership from the build — a Maven
aggregator's `<modules>`, a Gradle parent's subprojects — not from name
similarity. Test artifacts are members only when listed. A multi-module with fewer
than two members in the node set is skipped and reported, and so is a view group.
Explicit `pin_groups` come first and win any overlap, then `view_groups`, then
`aggregator_groups`.

`place` overrides the computed depth and stacks a group above everything else,
lowest value nearest the rest of the graph — `{"name": "Tests", "place": 2}` with
`{"name": "Adapters", "place": 1}` puts tests on top and adapters directly below
them. Reach for it when a band's position is a claim about the architecture rather
than something the edges imply: "tests sit above everything" is true by intent,
and the longest path has no reason to agree. Check first what else depends on the
group you are lifting — anything left below it becomes an upward violation, which
is reported but is usually a sign the placement was wrong.

`min_level` raises a group without flattening it: `{"name": "Extensions", "names":
[...], "span": true, "min_level": 3}` puts the group's lowest member on level 3 or
higher. The members keep their relative levels, and the levels of the whole graph
are computed again, so everything that depends on the group moves up with it and
no edge turns upward. It works for pinned groups too. A band the lift leaves empty
stays empty: it shows where the group was raised. If the group already starts at
that level or higher, nothing changes, and the script says so.

This is the useful part: **pinning can contradict the dependencies**, and the
script does not hide that. If a non-member sits between two members in the
dependency order, it gets pulled onto the same band, and the edges that no longer
point downward are counted, listed in the script's output, and drawn in red on the
page — solid for an upward edge, dashed for one that stays within a layer.

That makes the layer a hypothesis you can test rather than a decoration. Zero
violations means the grouping is real; a handful names exactly which dependencies
break it. Report the number either way — "the API modules form a clean layer" is a
finding, and so is its opposite.

Edges *inside* a pinned layer are counted separately and drawn dotted in the
normal coupling colour, not red. Collapsing a group onto one band makes its own
internal edges horizontal by construction, so flagging them as violations would
cry wolf. Their count is still worth reading: a layer with no internal edges is a
set of independent siblings, one with many is a cluster that happens to share a depth.

**Two groups with no edges between them can be stacked in either order.** The level
assignment only constrains a layer relative to what it actually depends on. When
you pin several groups, check whether edges run between them before describing the
picture as "A sits above B" — if none do, that vertical order is an artifact of the
layout, and a reader will wrongly infer a dependency from it. Say so.

## 2. Build

```bash
python3 scripts/make_data.py input.json graphdata.json
python3 scripts/build_page.py graphdata.json /path/to/output.html
```

`make_data.py` computes each node's level as the longest dependency chain beneath
it, counts degrees and coupling totals, flags test nodes, and detects cycles. It
prints the node/edge/level/cycle counts and a per-level roster — **read that
output**; you can describe the layering straight from stdout without re-reading
`graphdata.json`. If it reports cycles, say so: levels are still assigned (the
cycle is condensed to a single level and its members get a red outline) but "every
arrow points downward" stops being true, and that is worth telling the user.

`build_page.py` checks the data before it writes the page — every node has a
level, every edge two endpoints among the nodes, every group index a group — and
writes nothing when a check fails. Fix the input and rerun `make_data.py`.

## 3. Check it, then hand it over

Run the page check, and fix what it reports before you hand the page over:

```bash
python3 scripts/check_page.py /path/to/output.html
```

It loads the page in headless Chromium and checks what a reader would see: every
node drawn, the graph inside the canvas after the initial fit, every label inside
its node, every group box around all its members, and no errors in the console.
Exit code 0 is a pass, 1 a failure with one line per problem. Exit code 2 means
Playwright for Python isn't installed and **the page was not checked**: tell the
user so, with the install command it prints, rather than handing the page over as
checked. If you can see the page yourself, look at it once as well.

**Do not publish this to claude.ai unless the user asks.** Dependency graphs
expose internal architecture and module names. Default to a local file; a
published page is a decision for the user, not a convenience for you.

## What the reader gets

- Click any node to trace it: dependencies highlight in orange below, dependents
  in aqua above, and the side panel lists both with exact weights, heaviest first.
  Every name there is clickable, so the graph can be walked.
- Search, a minimum-coupling slider that thins incidental edges, a toggle that
  drops test nodes and relayouts without them, and a dim-unrelated toggle.
- A full-screen button, zoom and pan, hover tooltips, and a table of every edge
  sorted by weight.

## Encoding decisions worth keeping

These are deliberate; change them only with a reason.

- **Coupling is a magnitude, so it gets one blue ramp light-to-dark**, not
  assorted hues. Violet and green are reserved for the two directional roles and
  appear only on selection; red is reserved for status and never used as a role.
  Both roles are named in the legend, and test nodes are dashed, so neither
  distinction rests on colour alone.
- **Direction is drawn, not merely coloured.** Highlighted and violating edges
  carry an arrowhead. Without one, an edge's direction is only implied by the role
  colour it takes on selection — so the moment a violation turns red, the identical
  line reads as "depends on" from one end and "is depended on by" from the other,
  and only one of those is true. The head settles it from either end. Scale the
  head with the stroke (`markerUnits="strokeWidth"`): a fixed-size head is a few
  pixels at the zoom that fits a whole graph — present in the DOM, invisible on
  screen — and that is exactly the zoom where direction matters. The node at the
  other end is tinted by role as well, so direction still reads when the edge
  itself has given up its colour to red.
- **Edges attach to the side they actually leave and arrive on.** Normal edges run
  down, violations run up, edges inside a layer run across. Using the downward
  attachment for all three drives the upward and flat ones through their own boxes
  and buries the arrowhead inside the node.
- **Node order within a level comes from barycentre sweeps**, not the name. The
  point is fewer crossing edges. Never hand-pick an order — with a layered drawing,
  a chosen order invents apparent structure that is not in the data.
- **Labels hide below a zoom threshold.** At a zoom that fits 78 nodes, text
  renders about four pixels tall and turns to noise. The overview shows shape;
  names arrive on zoom.
- **A violation keeps its red under selection, and gets weight instead of hue.**
  Selecting a node recolours its edges to the two directional roles, which would
  repaint a red violation and hide the finding exactly when someone is inspecting
  the node it belongs to. So red wins — and because red then costs the edge its
  out/in colour, stroke weight has to carry "this one is yours": a selected
  violation is drawn far thicker than an unselected one, not a hair above it.
  Direction still reads from the node outlines and the side panel. Weight is the
  selection's to spend, though: a violation that does *not* touch the selected node
  drops back to its own coupling weight, so the only heavy red lines are the ones
  the reader is actually inspecting. A minimum weight for violations applies only
  when nothing is selected, where there is no competition and the point is simply
  that they can be spotted.

## Things that bite

- **Fit to the rendered bounding box** (`root.getBBox()`), not to computed layout
  numbers — they drift apart as soon as anything about the layout changes, and the
  graph ends up clipped.
- **Refit from a `ResizeObserver`**, not a timer after `fullscreenchange`. A timer
  can fire before the browser has finished resizing.
- **A standalone file needs `<meta charset="utf-8">`.** `build_page.py` adds it.
  Without it every arrow and middot in the page renders as mojibake.
- **Screenshots may be downscaled** on a HiDPI display. Before "fixing" a
  clipped-looking graph, read the real geometry from the page instead — an
  element's `getBoundingClientRect()` against the canvas width settles it in one
  call, where eyeballing a scaled image does not.

## Files

- `assets/template.html` — the page. A fragment with a `__DATA__` placeholder and
  no `<html>`/`<head>` wrapper, so it can serve as an artifact body too. Palette
  tokens sit at the top; both light and dark are defined explicitly.
- `scripts/make_data.py` — edges in, page data out. Levels, degrees, cycles, and a
  per-level roster on stdout.
- `scripts/build_page.py` — checks the data, inlines it and wraps it into a real
  document.
- `scripts/check_page.py` — renders the page headless (Playwright) and reports
  missing nodes, overflow after the fit, labels outside their nodes, group boxes
  missing members, and console errors.

The `graphdata.json` it writes is minified with single-letter keys (read it only
if you must — the stdout roster usually suffices). **Never edit it by hand.** A
level is a global property: one node's level depends on everything beneath it, and
everything above it depends on that level. Changing some levels without computing
the rest makes edges point upward that don't in the code, and the page then reports
violations that don't exist. To move a group, change the input (`place`,
`min_level`) and run `make_data.py` again.

- top level: `title`, `project`, `scanned`, `source`, `unit`, `coverage` (the
  "n of m" note, or null for a complete set), `maxLevel`,
  `cycles`, `violations`, `internal`, `levelNames` (bands owned by a group),
  `groups` (pin-group names, in `pin_groups` order), `nodes`, `edges`.
- each node (`nodes[]`): `n` name, `l` level (0 = foundation), `t` is-test, `c`
  in-a-cycle, `g` pin group (1-based index into `groups`, 0 = none), `iw`/`ow` in/out coupling weight, `id`/`od` in/out degree.
- each edge (`edges[]`): `[from_index, to_index, weight]`, indices into `nodes`.

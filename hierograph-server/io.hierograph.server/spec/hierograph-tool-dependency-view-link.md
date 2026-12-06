# Hierograph Tool `dependency_view_link` — Specification

`dependency_view_link` returns a link to the web UI's **Dependencies screen** showing one
dependency question: what depends on a node, what a node uses, both at once, or how one
node uses another. The agent answers in text; the link is for the user who wants to browse the whole
result, check its evidence, or continue on their own.

Concepts shared by all tools (node ids, errors, views) are defined in the
[MCP tools specification](hierograph-mcp-tools.md). The screen itself, and how it reads the
link, is the web UI's start screen (`hierograph-web/src/routes/index.tsx`, and
`hierograph-web/docs/architecture.md`, "URL state").

---

## Contents

1. [Purpose](#1-purpose)
2. [Parameters](#2-parameters)
3. [Behaviour](#3-behaviour)
4. [Response](#4-response)
5. [Errors](#5-errors)
6. [Working with the tool](#6-working-with-the-tool)
7. [Guarantees](#7-guarantees)

---

## 1. Purpose

The input is the dependency in the agent's terms, those of `aggregated_dependencies` (the
depender is the source, the depended-on the target), not in the screen's (selection,
direction, picks). The tool translates it into the screen's URL parameters, so the agent
never learns them, and checks it against the graph, so the agent can tell an empty screen
before handing it out. The URL alone carries the state; nothing is stored in the server.

## 2. Parameters

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `sourceId` | integer | one of the three | The depender. |
| `targetId` | integer | one of the three | The depended-on. |
| `nodeId` | integer | one of the three | A node whose dependencies are shown in both directions. Not with `sourceId` or `targetId`. |
| `kinds` | array of strings | no | The dependency kinds to show, by name (`calls`, `extends`, …, as in an edge's `kinds`). Without it, every kind. |
| `show` | boolean | no | Also open the link at once in the web UI the user has open. Use it when the user asked to see it, or is looking at the UI. |
| `view` | string | no | The view to show the screen in (shared parameter). |

## 3. Behaviour

1. **What the screen shows.**

   | Given | Question | Screen |
   |---|---|---|
   | `targetId` | What depends on X? | X selected, incoming dependencies |
   | `sourceId` | What does X use? | X selected, outgoing dependencies |
   | `nodeId` | The dependencies of X, no direction named | X selected, no direction: the screen's automatic view shows both when X has both, otherwise the one it has |
   | both | How does A use B? | A selected, outgoing, B picked in `Uses` and `Uses` filtered to B: the tree shows only B, the list the dependencies from A into B |

   With both, the source is selected: "what A uses, narrowed to B" is the reading of "why
   does A depend on B". Neither end may lie inside the other: the screen shows only
   dependencies that leave the selection.

   The filter on `Uses` ignores every top-level node except the one that holds B; when B
   lies below the top level, that node is ignored too and B kept below it (the nearest
   mark decides). So the tree shows B alone, not B among everything A uses.

   `nodeId` is for a question that names no direction ("the dependencies of X"): the agent
   doesn't have to guess one, and the user sees both sides at once.
2. **The link.** `<ui_url>?view=<view>&selected_ids=<id>&dependency_direction=<incoming|outgoing>&uses_pick_ids=<id>&uses_ignored_ids=<ids>&uses_kept_ids=<id>&dependency_kinds=<kinds>`,
   on the server's web UI URL (`server_info`'s `ui_url`). `view` only when the call names
   one, `dependency_direction` not with `nodeId`, `uses_pick_ids` and the `Uses` filter only with both ends,
   `dependency_kinds` only with `kinds`. These
   parameters are a contract with the agent (`hierograph-web/docs/architecture.md`).
3. **The trees open by themselves.** The link carries no open rows: the screen opens the
   hierarchy down to the selection, the `Uses` tree down to the pick and the pick down to
   the types behind the dependency, and writes them into the URL, so a reload or a copied
   link keeps what was shown.
4. **Members are lifted.** The screen ends at types: a method or field id is replaced by
   its declaring type and reported in `summary.lifted`.
5. **Kinds.** A kind that no dependency of the graph has is left out of the link and
   reported in `summary.unknown_kinds`; with none left, the call is an `INVALID_KIND` error.
6. **Showing it.** With `show`, the server also pushes the link to every open web UI
   tab: each tab subscribes to `GET /ui-events` (Server-Sent Events) and loads the link
   as a new page, so the user's Back button returns to what they were looking at. Only
   the part of the URL after the UI's base is sent, and a tab follows only links inside
   the UI. `summary.shown_in_tabs` says how many tabs it reached; 0 means no UI is open.
   A browser doesn't let a page bring its own tab to the front: the tab switches, the user
   still has to look at it.
7. **The summary** counts what the screen lists: the selection's dependencies in the
   direction shown that leave it, narrowed to the target with both ends, after the kind
   filter, in the units of `aggregated_dependencies`. With `nodeId`, both directions:
   `weight` and `type_pair_count` are their sums, `incoming` and `outgoing` each one.

## 4. Response

```json
{
  "url": "http://localhost:8765/ui/?selected_ids=4711&dependency_direction=outgoing&uses_pick_ids=4802",
  "view": null,
  "summary": {
    "weight": 19,
    "type_pair_count": 1,
    "connected": true,
    "lifted": [],
    "unknown_kinds": []
  }
}
```

| Field | Description |
|-------|-------------|
| `url` | The link to hand to the user. |
| `view` | The view the screen shows, or `null` for the hierarchy as scanned. |
| `summary.weight` | The references the screen lists, after the kind filter. |
| `summary.type_pair_count` | The type-to-type dependencies the screen lists. |
| `summary.incoming`, `summary.outgoing` | Only with `nodeId`: `{weight, type_pair_count}` of each direction. |
| `summary.connected` | Only with both ends: whether any dependency (of the kinds shown) leads from the source's subtree into the target's. |
| `summary.lifted` | Members replaced by their type, as `{"memberId", "typeId"}`. |
| `summary.unknown_kinds` | Kinds the graph doesn't have, left out of the link. |
| `summary.shown_in_tabs` | Only with `show`: the open UI tabs the link was sent to; 0 when none is open. |

## 5. Errors

| Code | When | Recovery |
|------|------|----------|
| `INVALID_PARAMETER` | none of `sourceId`, `targetId` and `nodeId`; `nodeId` with one of the others; or one end lies inside the other | Pass one end, two of which neither contains the other, or `nodeId` alone. |
| `NODE_NOT_FOUND` | an id names no node (in the view, when one is named) | Look the node up with `find_node`. |
| `INVALID_KIND` | `kinds` names only kinds the graph doesn't have; `valid_kinds` lists those it has | Use kinds from `valid_kinds`, or leave `kinds` out. |
| `LINK_TOO_LONG` | the URL would exceed 7000 characters | Fewer kinds, or a shorter view name. |
| `UI_UNAVAILABLE` | the server doesn't know its web UI's URL yet | Retry once the server is ready. |
| `VIEW_NOT_FOUND`, `VIEW_INVALID` | as for every tool that takes `view` | See the MCP tools specification. |

## 6. Working with the tool

- Answer the question first, with the dependency tools; offer the link when the user wants
  to browse a large result or check the evidence, not with every answer.
- When the user asks for "the dependencies of X" without a direction, pass `nodeId`, not
  a guessed direction.
- Check the summary against what you told the user: a `weight` of 0, or `connected: false`,
  means the screen will be empty.
- With `show`, say so in the answer; with `shown_in_tabs` 0, hand out the `url` instead.
- Pass the ids the answer was about: a member found at detail level is lifted to its type.

## 7. Guarantees

- Nothing is stored: the same arguments give the same link.
- The link names nodes by id; it shows the same dependencies after a rescan as long as the
  ids name the same nodes.

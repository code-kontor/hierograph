---
name: hierograph-web-ui
description: Open hierograph's web UI and show things in it from the agent session. The UI is a companion to the session — it visualises and explores what is hard to show in a terminal (a node's dependencies as trees, the hierarchy in a view) — and the server steers it: it builds links into a given state, opens them at once in the tab the user has open, and the open UI follows a rebuilt graph and new or changed views on its own. Trigger when the user says "open the web UI", "open hierograph in the browser", "show me this in the UI", "can I see these dependencies", "let me browse this", "put it on the screen", or when they paste a link from hierograph's web UI (localhost …/ui/?selected_ids=…). Do NOT use for answering dependency questions themselves (query the hierograph tools directly), planning an extraction (hierograph-extract), or first-time setup (hierograph-bootstrap).
---

# hierograph-web-ui — open the web UI and show things in it

The hierograph server serves a web UI next to its MCP endpoint. It is the **companion** to
this session, not a replacement: the agent answers in text, and the UI shows what a terminal
can't, so the user can check the evidence and go on browsing on their own. It is single-user
and local: one server per workspace, every open tab is the user's.

The server holds no UI state. A screen's state lives in its URL, so a link restores exactly
what it names, and the server can show such a link in the open UI.

## 0. Check the server

Call `server_info` once and compare its `workspace` with the build root of the project you
are working in. If they differ, the client is connected to another project's server: stop
and tell the user.

`server_info` also returns `ui_url`, the UI's address, e.g. `http://localhost:8765/ui/`. When
it is `null`, the server runs without a web server: there is no UI to open.

## 1. Open the UI

Hand the user `ui_url`. Open it in their browser yourself only when they ask you to:
`open <ui_url>` on macOS, `xdg-open <ui_url>` on Linux, `start <ui_url>` on Windows. Once a
view is chosen (§2.1), add it: `<ui_url>?view=<view>`. That's also how to "reset" the UI:
the screen without a selection, picks or filters, in the chosen view.

- **In Docker,** `ui_url` is the address the server advertises (`hierograph.server.url`),
  so it already uses the host's port mapping. Don't rewrite it.
- **Don't drive the browser** (browser automation, AppleScript) to open or change a page.
  Opening a link in the user's open tab is what `show=true` is for (§3).

What the user finds there:

- **Dependencies** (the start screen): the hierarchy tree on the left. For the selected node,
  three trees — `Used by`, the selection, `Uses` — and a list of the type-level
  dependencies between them, with filters by kind and by node.
- **The view menu:** the hierarchy as scanned, or a view (multi-module, layers, a
  restructuring view). It lists the project's views and the ones defined at runtime.
- **The status indicator** in the header: whether the graph is loaded or updating, and
  what needs attention (artifacts not compiled yet). A click opens the status panel.

The structure map is switched off in this release, and so is its link tool
(`structure_map_link`). Don't offer it.

## 2. Hand out a link

Offer a link when the user wants to browse a result, check its evidence, or continue on
their own — **not with every answer**. A link doesn't help you: you never see the screen.

Build it with `dependency_view_link`, never by hand: the tool knows the parameter names, the
encoding and the UI's base URL. The one exception is a filter on a tree (§2.2), which the tool
can't set. Give the dependency in the terms of `aggregated_dependencies`
(the depender is the source, the depended-on the target):

| Question | Call | The screen |
|---|---|---|
| The dependencies of X (no direction named) | `nodeId=X` | X selected, both directions |
| What depends on X? | `targetId=X` | X selected, incoming |
| What does X use? | `sourceId=X` | X selected, outgoing |
| How does A use B? Why does A use B? | `sourceId=A, targetId=B` | A selected, B picked in `Uses` and `Uses` filtered to B, the list narrowed to the dependencies between them |

- **Unsure which direction the user means? Show both** with `nodeId`. "Show me the
  dependencies of X" names no direction: don't guess one. Use `sourceId` or `targetId`
  only when the user says "what X uses" or "what uses X".
- Add `kinds` (`calls`, `extends`, …) when your answer was about some kinds, and `view` as
  settled in §2.1.
- **Check the summary before handing out the url.** `weight` and `type_pair_count` are in
  the units of `aggregated_dependencies`, after the kind filter: compare them with what you
  just told the user. With `nodeId`, `summary.incoming` and `summary.outgoing` count each
  direction. A `weight` of 0, or `connected: false`, means an empty screen; say so instead
  of handing it out.
- The screen ends at types: a method or field is shown as its type. Mention the members in
  `summary.lifted`.
- One end must not lie inside the other (`INVALID_PARAMETER`): pick two nodes of which
  neither contains the other.

### 2.1 Which view

The same node looks different in each view, so the view is the user's choice, not yours.

- **The user names a view:** use it. If no view has that name (`VIEW_NOT_FOUND` lists the
  views there are), ask which one they mean, offering the close names. Don't pick one
  yourself, not even an obvious near miss.
- **The user names none:** call `list_views`. If it lists any view, there is more than one
  to choose from (the listed views and the hierarchy as scanned): **ask which one to use**,
  naming them. Only without any view, use the hierarchy as scanned, without asking.
- **Once a view is chosen, it is locked in.** Reuse it for everything that follows in the
  conversation: every link, every `show`, and opening or resetting the UI
  (`<ui_url>?view=<view>`, not the bare `ui_url`). Never drop it or switch to another view,
  including the hierarchy as scanned, until the user names another one.

### 2.2 Pick or filter

The screen has two ways to narrow a tree to a node, and they mean different things. Use the
one the user's words ask for:

| The user says | Means | Set |
|---|---|---|
| "how does A use B", "why does A depend on B", "narrow to B" | **Pick** B: B is selected in its tree, the list shows the dependencies between the selection and B. The tool also filters `Uses` to B, so the tree shows B alone | `sourceId=A, targetId=B` (the tool) |
| "filter to B", "only B", "leave out C", "without C" | **Filter:** the tree and the list leave out the ignored nodes; nothing is picked | the tree's ignored and kept nodes (below) |

A filter lives in two parameters per tree, with the tree's prefix: `used_by_`, `selection_`,
`uses_`:

- `<tree>_ignored_ids`: nodes left out, with everything below them.
- `<tree>_kept_ids`: exceptions below an ignored node. The nearest mark decides: for a node,
  it and then its ancestors are looked up, nearest first, and the first mark found wins. An
  id in both lists counts as ignored.

To filter a tree to **only X**, ignore every top-level node of the view except X (find them
with `list_children` on the view's root, the `parent_id` of a top-level node; External
Types is one of them). When X lies deeper, also ignore its top-level ancestor and keep X.
Never put X itself into the ignored ids. To **leave out** C, ignore C.

The tool can't set a filter. Build the link with `dependency_view_link` (in the chosen view,
without `show`), append the filter parameters to its `url` (comma-separated ids), and open
that URL (§1): the server pushes only links its tools built, so it opens as a new tab. Say
so, and say what the filter leaves out.

## 3. Show it in the open UI

When the user asked to see it, or is looking at the UI, pass `show=true`. The server sends
the link to every open UI tab, and each loads it as a new page, so the user's Back button
returns to what they were looking at.

- `summary.shown_in_tabs` says how many tabs it reached. **0 means no UI is open**: hand out
  the `url`, or open it (§1) if the user asked you to.
- Only links the server builds for its own UI are shown, so nothing else can steer the tab.
- The screen opens its trees down to the selection and the pick on its own, and down to the
  types behind the dependency.

## 4. What the UI picks up on its own

The open UI asks the server about every 5 seconds whether something changed, and refreshes
what it shows. Nothing to do from the session:

| Change in the server | The open UI |
|---|---|
| A new graph generation: the server followed a build, or `reload_graph` | Reloads the screen's data, keeping its URL state. Node ids are stable, so selections and picks stay. The status indicator shows "Updating graph" meanwhile. |
| `define_view` or `delete_view`, or a view file changed | The view menu lists the views as they are now. |

The UI doesn't switch to a new view by itself. To show one, hand out or show a link with
that `view` (§2, §3).

## 5. Read a link the user pastes

The UI can't send anything into the conversation, so the user pastes its URL ("look at
this"). Its ids work with every tool. The parameters that carry meaning:

| Parameter | Meaning |
|---|---|
| `selected_ids` (older: `selected_id`) | The subject: one node, or several taken together. |
| `selected_cycle_ids` | The subject is a cycle: its members. |
| `used_by_pick_ids` | Picked in `Used by`: nodes that use the subject. |
| `uses_pick_ids` | Picked in `Uses`: nodes the subject uses. |
| `selection_pick_ids` | Picked in the selection tree: parts of the subject. |
| `dependency_direction` | `incoming`, `outgoing` or `both`; chosen automatically without it. |
| `dependency_kinds` | Comma-separated kind names: only these kinds. |
| `used_by_ignored_ids`, `selection_ignored_ids`, `uses_ignored_ids` | Filters: nodes left out of that tree, with everything below them. |
| `used_by_kept_ids`, `selection_kept_ids`, `uses_kept_ids` | Exceptions below an ignored node (§2.2). |
| `view` | The view; without it, the hierarchy as scanned. |

The `*_pick_ids` are comma-separated; older links have the singular `used_by_pick_id`, … .
Answer from the tools with these ids, e.g. "how does the selection use the pick" is
`aggregated_dependencies(sourceIds=[<selected_ids>], targetIds=[<uses_pick_ids>])`, in the
link's `view`. With filters, leave out what they ignore. The other parameters (open rows, the
list's direction) are the UI's own state and can be ignored.

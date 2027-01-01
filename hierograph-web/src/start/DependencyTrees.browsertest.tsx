import { describe, expect, it, onTestFinished, vi } from "vitest";
import { type Locator, userEvent } from "vitest/browser";

import { AppFrame } from "@/frame/AppFrame";
import type { Screen } from "@/frame/screens";
import dependencySet from "@/testing/fixtures/DependencySet.json";
import dependencySetChildren from "@/testing/fixtures/DependencySetChildren.json";
import ignoreMarks from "@/testing/fixtures/IgnoreMarks.json";
import { renderWithRouter } from "@/testing/render";

import { StartPage } from "./StartPage";

const SCREENS = [
  { path: "/", label: "Dependencies", needsGraph: false },
] as unknown as Screen[];

// The id of a recorded selection, by its qualified name.
function idOf(text: string): string {
  const entry = dependencySet.entries.find(
    (candidate) =>
      candidate.variables.ids.length === 1 &&
      candidate.data.hierarchicalGraph.nodes.nodes[0].text === text,
  );
  if (!entry) throw new Error(`No recorded selection ${text}`);
  return entry.variables.ids[0];
}

// The id of a node in the recorded dependency trees, by its qualified name.
function treeIdOf(text: string): string {
  const pattern = new RegExp(
    `"id":\\s*"(\\d+)",\\s*"text":\\s*"${text.replaceAll(".", "\\.")}"`,
  );
  const found = JSON.stringify(dependencySetChildren).match(pattern);
  if (!found) throw new Error(`No recorded tree node ${text}`);
  return found[1];
}

// The id of a node a recorded filter state marks, by its qualified name.
function markIdOf(text: string): string {
  const nodes = ignoreMarks.entries.flatMap(
    (entry) => entry.data.hierarchicalGraph.nodes.nodes,
  );
  const node = nodes.find((candidate) => candidate.text === text);
  if (!node) throw new Error(`No recorded mark ${text}`);
  return node.id;
}

const LIB = "org.hg.fixture.locations.lib";
const APP = "org.hg.fixture.locations.app";
const ISOLATED = "org.hg.fixture.basic.isolated";
const MODULE = "io.hierograph.examples:fixture-app:1.0.0";
// Used by cycle.alpha, uses cycle.gamma: both directions.
const BETA = "org.hg.fixture.basic.cycle.beta";
const ALPHA = "org.hg.fixture.basic.cycle.alpha";

// Both directions unless the search names one (the page's default is
// incoming only): most tests look at all three trees and both tabs.
function renderStart(search: string) {
  return renderWithRouter(
    <AppFrame screens={SCREENS}>
      <StartPage />
    </AppFrame>,
    "/",
    search.includes("dependency_direction=")
      ? search
      : `${search}&dependency_direction=both`,
  );
}

// The page as a link without a direction opens it.
function renderStartByDefault(search: string) {
  return renderWithRouter(
    <AppFrame screens={SCREENS}>
      <StartPage />
    </AppFrame>,
    "/",
    search,
  );
}

type StartRender = Awaited<ReturnType<typeof renderStart>>;

// The three trees and the list's two tabs in the pane below.
function pane(screen: StartRender) {
  return {
    usedBy: screen.getByRole("region", { name: "Used by" }),
    selection: screen.getByRole("region", { name: "Selection" }),
    uses: screen.getByRole("region", { name: "Uses" }),
    // The list's region, in its tab with both directions shown.
    incoming: screen.getByRole("region", { name: "Incoming dependencies" }),
    outgoing: screen.getByRole("region", { name: "Outgoing dependencies" }),
  };
}

// A row's own counts in the Selection tree's two columns (none elsewhere):
// each column, its number, and whether it is drawn subtle.
function countsOf(item: Element) {
  // The row's own cells come first: its children's rows follow it.
  const row = item.querySelector("[data-count]")?.parentElement;
  const cells = row?.querySelectorAll<HTMLElement>(":scope > [data-count]");
  return Array.from(cells ?? []).map((cell) => ({
    column: cell.dataset.count,
    value: cell.textContent,
    subtle: cell.classList.contains("text-fg-subtle"),
  }));
}

// Opens a side tree of `beta` down to the `cycle` package.
async function openCycle(tree: ReturnType<typeof pane>["usedBy"]) {
  await tree.getByRole("button", { name: "Expand fixture-app" }).click();
  await tree.getByRole("button", { name: "Expand org.hg.fixture" }).click();
  await tree.getByRole("button", { name: "Expand basic" }).click();
  await tree.getByRole("button", { name: "Expand cycle" }).click();
}

const WEB = "org.hg.fixture.locations.app.web";

// Opens the users of `lib` down to its web controllers.
async function openWeb(usedBy: ReturnType<typeof pane>["usedBy"]) {
  await usedBy.getByRole("button", { name: "Expand fixture-app" }).click();
  await usedBy.getByRole("button", { name: "Expand org.hg.fixture" }).click();
  await usedBy.getByRole("button", { name: "Expand locations" }).click();
  await usedBy.getByRole("button", { name: "Expand app" }).click();
  await usedBy.getByRole("button", { name: "Expand web" }).click();
}

// Opens an element's context menu, as a right click does.
function rightClick(element: Element) {
  element.dispatchEvent(
    new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: 10,
      clientY: 10,
    }),
  );
}

// Opens the Copy submenu of the context menu open now, and clicks its entry
// `name`; returns the entry's preview. A click on the element: moving the
// pointer there from the trigger would leave the submenu.
async function copyEntry(screen: StartRender, name: string) {
  await screen.getByRole("menuitem", { name: "Copy" }).click();
  const entry = screen
    .getByRole("menu", { name: "Copy" })
    .getByRole("menuitem", { name, exact: true });
  await expect.element(entry).toBeVisible();
  const preview = entry.element().getAttribute("aria-description");
  (entry.element() as HTMLElement).click();
  return preview;
}

describe("DependencyTrees", () => {
  it("shows what uses the selection, the selection reduced to its dependencies, and what it uses", async () => {
    const screen = await renderStart(`?selected_ids=${idOf(LIB)}`);
    const { usedBy, selection, uses } = pane(screen);

    // The selection, closed at first; open, with all its children.
    await expect
      .element(selection.getByRole("treeitem", { name: LIB }))
      .toHaveAttribute("aria-expanded", "false");
    await selection.getByRole("button", { name: `Expand ${LIB}` }).click();
    const children = selection
      .getByRole("group")
      .first()
      .getByRole("treeitem", { name: /^(audit|customer|order|report)$/ });
    await expect.element(children.first()).toBeVisible();
    expect(children.elements()).toHaveLength(4);

    // Opening a package loads its children.
    await selection.getByRole("button", { name: "Expand order" }).click();
    await expect
      .element(selection.getByRole("treeitem", { name: "OrderService" }))
      .toBeVisible();
    await expect
      .element(selection.getByRole("treeitem", { name: "detail" }))
      .toBeVisible();

    // The users in their hierarchy, folded as the hierarchy tree folds it.
    await usedBy.getByRole("button", { name: "Expand fixture-app" }).click();
    await usedBy.getByRole("button", { name: "Expand org.hg.fixture" }).click();
    await usedBy.getByRole("button", { name: "Expand locations" }).click();
    await usedBy.getByRole("button", { name: "Expand app" }).click();
    await expect
      .element(usedBy.getByRole("treeitem", { name: "batch.nightly" }))
      .toHaveAttribute(
        "aria-description",
        expect.stringContaining(
          "folded from org.hg.fixture.locations.app.batch",
        ),
      );
    await usedBy.getByRole("button", { name: "Expand web" }).click();
    await expect
      .element(usedBy.getByRole("treeitem", { name: "OrderController" }))
      .toBeVisible();

    // lib uses nothing outside itself.
    await expect
      .element(uses.getByText(`${LIB} depends on nothing outside itself.`))
      .toBeVisible();
  });

  it("shows what the selection uses on the right", async () => {
    const screen = await renderStart(`?selected_ids=${idOf(APP)}`);
    const { selection, uses } = pane(screen);

    await expect
      .element(selection.getByRole("treeitem", { name: APP }))
      .toHaveAttribute("aria-expanded", "false");
    await uses.getByRole("button", { name: "Expand fixture-app" }).click();
    await uses.getByRole("button", { name: "Expand org.hg.fixture" }).click();
    await uses.getByRole("button", { name: "Expand locations" }).click();
    await uses.getByRole("button", { name: "Expand lib" }).click();
    await expect
      .element(uses.getByRole("treeitem", { name: "order" }))
      .toBeVisible();
  });

  it("folds a chain of lone packages into one row, as the hierarchy tree does", async () => {
    const screen = await renderStart(
      `?selected_ids=${idOf(MODULE)}&selection_expanded_ids=${idOf(MODULE)}`,
    );
    const { selection } = pane(screen);

    // org › org.hg › org.hg.fixture: one row, which names what it stands for.
    const folded = selection.getByRole("treeitem", { name: "org.hg.fixture" });
    await expect
      .element(folded)
      .toHaveAttribute(
        "aria-description",
        expect.stringContaining("folded from org, org.hg"),
      );
    await expect
      .element(selection.getByRole("treeitem", { name: "org", exact: true }))
      .not.toBeInTheDocument();
    await expect
      .element(folded.getByText("org.hg.fixture", { exact: true }))
      .toHaveAttribute("title", "org.hg.fixture\nfolded: org, org.hg");

    await selection
      .getByRole("button", { name: "Expand org.hg.fixture" })
      .click();
    await expect
      .element(selection.getByRole("treeitem", { name: "basic" }))
      .toBeVisible();
    await expect
      .element(selection.getByRole("treeitem", { name: "locations" }))
      .toBeVisible();
  });

  it("shows a selection without dependencies as its root alone", async () => {
    const screen = await renderStart(`?selected_ids=${idOf(ISOLATED)}`);
    const { usedBy, selection } = pane(screen);

    await expect
      .element(selection.getByRole("treeitem", { name: ISOLATED }))
      .toHaveAttribute("aria-description", "0 dependencies, 0 references");
    await expect.element(selection.getByRole("group")).not.toBeInTheDocument();
    await expect
      .element(usedBy.getByText(`Nothing outside ${ISOLATED} depends on it.`))
      .toBeVisible();
  });

  it("asks for a single node when a cycle is selected", async () => {
    const screen = await renderStart(
      `?selected_cycle_ids=${idOf(LIB)},${idOf(APP)}`,
    );

    await expect
      .element(
        screen.getByText(
          "Select a single node in the hierarchy to see its dependencies.",
        ),
      )
      .toBeVisible();
  });

  it("lists the types on the other side below, one row each, in groups by module (#106)", async () => {
    const screen = await renderStart(`?selected_ids=${idOf(LIB)}`);
    const { incoming } = pane(screen);

    await expect
      .element(incoming.getByRole("heading"))
      .toMatchTextContent("13 dependencies · 25 references");
    // The types that use `lib`, by module, the heaviest first.
    const group = incoming.getByRole("row", { name: /^fixture-app: / });
    await expect
      .element(group)
      .toHaveAccessibleName(
        "fixture-app: 13 dependencies, 25 references, 4 types",
      );
    // Closed to start with: the groups alone.
    await expect.element(group).toHaveAttribute("aria-expanded", "false");
    await incoming.getByRole("button", { name: "Expand fixture-app" }).click();
    const rows = incoming
      .getByRole("treegrid")
      .getByRole("row")
      .elements()
      .filter((row) => row.getAttribute("aria-level") === "2");
    expect(rows.map((row) => row.getAttribute("aria-label"))).toEqual([
      "OrderController, 9 references: calls 3, instantiates 2, has type 2, parameter type 1, returns 1",
      "NightlyReportJob, 6 references: calls 2, has type 2, extends 1, parameter type 1",
      "CustomerController, 5 references: implements 1, calls 1, has type 1, parameter type 1, returns 1",
      "ReportController, 5 references: calls 1, reads field 1, has type 1, parameter type 1, annotated by 1",
    ]);
    // Its package beside the name, `n sources`, the kinds in full.
    const row = incoming.getByRole("row", { name: /^OrderController,/ });
    await expect
      .element(row)
      .toMatchTextContent(
        /OrderController.*org\.hg\.fixture\.locations\.app\.web.*uses 3 types.*9.*calls 3 · instantiates 2 · has type 2 · parameter type 1 · returns 1/,
      );
  });

  it("opens a row to its dependencies, one line per type of the selection (#106)", async () => {
    const screen = await renderStart(`?selected_ids=${idOf(LIB)}`);
    const { incoming } = pane(screen);
    await incoming.getByRole("button", { name: "Expand fixture-app" }).click();
    const row = incoming.getByRole("row", { name: /^OrderController,/ });
    await expect.element(row).toHaveAttribute("aria-expanded", "false");

    await row.getByRole("button", { name: "Expand OrderController" }).click();

    await expect.element(row).toHaveAttribute("aria-expanded", "true");
    const lines = incoming
      .getByRole("row")
      .elements()
      .filter((line) => line.getAttribute("aria-level") === "3");
    expect(lines.map((line) => line.getAttribute("aria-label"))).toEqual([
      "uses Order, 4 references: calls 1, has type 1, instantiates 1, returns 1",
      "uses OrderService, 4 references: calls 2, has type 1, instantiates 1",
      "uses Customer, 1 reference: parameter type 1",
    ]);
  });

  it("switches between the incoming and the outgoing tab without a history entry", async () => {
    const screen = await renderStart(`?selected_ids=${idOf(BETA)}`);
    const { incoming, outgoing } = pane(screen);
    await expect
      .element(incoming.getByRole("heading"))
      .toMatchTextContent("1 dependency · 1 reference");
    const length = screen.router.history.length;

    await screen.getByRole("tab", { name: "Outgoing dependencies" }).click();

    await expect
      .element(outgoing.getByRole("heading"))
      .toMatchTextContent("1 dependency");
    await expect
      .poll(() => screen.router.state.location.search)
      .toHaveProperty("dependency_list_direction", "outgoing");
    expect(screen.router.history.length).toBe(length);

    // The first tab is the default and leaves no parameter behind.
    await screen.getByRole("tab", { name: "Incoming dependencies" }).click();
    await expect
      .poll(() => screen.router.state.location.search)
      .not.toHaveProperty("dependency_list_direction");
  });

  it("names each step in the history menu and jumps to one, Redo then going forward again", async () => {
    const screen = await renderStart(`?selected_ids=${idOf(LIB)}`);
    const { usedBy } = pane(screen);
    const search = () =>
      screen.router.state.location.search as Record<string, unknown>;
    const undo = screen.getByRole("button", { name: "Undo" });
    const redo = screen.getByRole("button", { name: "Redo" });
    const directions = screen.getByRole("radiogroup", { name: "Directions" });

    const row = usedBy.getByRole("treeitem").first();
    await expect.element(row).toBeVisible();
    const name = row.element().getAttribute("aria-label") ?? "";
    await row.getByText(name, { exact: true }).click();
    await expect.poll(() => search().used_by_pick_ids).toBeDefined();
    await expect
      .element(undo)
      .toHaveAttribute("title", `Undo: Pick ${name} in Used by (Back)`);
    await directions.getByRole("radio", { name: "Incoming" }).click();
    await expect.poll(() => search().dependency_direction).toBe("incoming");
    await directions.getByRole("radio", { name: "Outgoing" }).click();
    await expect.poll(() => search().dependency_direction).toBe("outgoing");

    // Newest first, the current step checked.
    await screen.getByRole("button", { name: "History" }).click();
    const steps = screen.getByRole("menuitemradio");
    await expect.element(steps.first()).toBeVisible();
    expect(steps.elements().map((item) => item.textContent)).toEqual([
      "Direction: outgoing only",
      "Direction: incoming only",
      `Pick ${name} in Used by`,
      "Opened the page",
    ]);
    await expect.element(steps.first()).toHaveAttribute("aria-checked", "true");

    // The third: the pick, before the views.
    await steps.nth(2).click();
    await expect.poll(() => search().dependency_direction).toBe("both");
    expect(search().used_by_pick_ids).toBeDefined();
    await expect.element(redo).toBeEnabled();
    await expect
      .element(redo)
      .toHaveAttribute("title", "Redo: Direction: incoming only (Forward)");
    await redo.click();
    await expect.poll(() => search().dependency_direction).toBe("incoming");
  });

  it("clears the history from the menu's first item: it starts again at the current state", async () => {
    const screen = await renderStart(`?selected_ids=${idOf(LIB)}`);
    const search = () =>
      screen.router.state.location.search as Record<string, unknown>;
    const undo = screen.getByRole("button", { name: "Undo" });
    const directions = screen.getByRole("radiogroup", { name: "Directions" });
    await directions.getByRole("radio", { name: "Incoming" }).click();
    await expect.poll(() => search().dependency_direction).toBe("incoming");
    await expect.element(undo).toBeEnabled();

    // First the item, then a divider, then the steps.
    await screen.getByRole("button", { name: "History" }).click();
    const menu = screen.getByRole("menu", { name: "History" });
    await expect.element(menu).toBeVisible();
    const first = menu.element().querySelector("[role=menuitem]");
    expect(first?.textContent).toBe("Clear History");
    expect(first?.nextElementSibling?.getAttribute("role")).toBe("separator");
    await screen.getByRole("menuitem", { name: "Clear History" }).click();

    await expect.element(undo).toBeDisabled();
    await expect.element(undo).toHaveAttribute("title", "Nothing to undo");
    expect(search().dependency_direction).toBe("incoming");

    // The next step undoes to the cleared start, and no further.
    await directions.getByRole("radio", { name: "Outgoing" }).click();
    await expect.poll(() => search().dependency_direction).toBe("outgoing");
    await screen.getByRole("button", { name: "History" }).click();
    const steps = screen.getByRole("menuitemradio");
    await expect.element(steps.first()).toBeVisible();
    expect(steps.elements().map((item) => item.textContent)).toEqual([
      "Direction: outgoing only",
      "Cleared the history",
    ]);
    await userEvent.keyboard("{Escape}");
    await undo.click();
    await expect.poll(() => search().dependency_direction).toBe("incoming");
    await expect.element(undo).toBeDisabled();
  });

  it("says when a row takes a selected row's place: in its menu, and after a ⌘-click (WP2)", async () => {
    const screen = await renderStart(`?selected_ids=${idOf(LIB)}`);
    const hierarchy = screen.getByRole("tree", { name: "Hierarchy" });
    const search = () =>
      screen.router.state.location.search as Record<string, unknown>;
    await hierarchy.getByRole("button", { name: "Expand lib" }).click();
    const order = hierarchy.getByRole("treeitem", {
      name: "order",
      exact: true,
    });
    await expect.element(order).toBeVisible();

    // Its menu names the row it would take the place of.
    await order.getByText("order", { exact: true }).click({ button: "right" });
    await expect
      .element(screen.getByRole("menuitem", { name: /^Select instead of lib/ }))
      .toBeVisible();
    await userEvent.keyboard("{Escape}");

    // ⌘-click: the notice says so, and its Undo takes it back.
    await order
      .getByText("order", { exact: true })
      .click({ modifiers: ["Meta"] });
    // order alone (no fixture names it: its id is the tree's).
    await expect.poll(() => search().selected_ids).not.toEqual([idOf(LIB)]);
    expect(search().selected_ids).toHaveLength(1);
    // At the row clicked, and announced.
    const undo = screen.getByRole("button", {
      name: "Undo: lib left the selection",
    });
    await expect.element(undo).toBeVisible();
    await expect
      .element(screen.getByRole("status").filter({ hasText: "left the" }))
      .toHaveTextContent(
        "lib left the selection. It contains order: a node and one inside it can't be selected together.",
      );
    // A DOM click: without the app's CSS the card doesn't wrap its reason,
    // and Undo lies past the viewport's edge.
    (undo.element() as HTMLElement).click();
    await expect.poll(() => search().selected_ids).toEqual([idOf(LIB)]);
    await expect.element(undo).not.toBeInTheDocument();
  });

  it("keeps the list's tab through the arrows' views, and says a click leaves Auto (WP2)", async () => {
    // Auto, showing both directions.
    const screen = await renderStartByDefault(
      `?selected_ids=${idOf(BETA)}&dependency_list_direction=outgoing`,
    );
    const search = () =>
      screen.router.state.location.search as Record<string, unknown>;
    const outgoingOnly = screen.getByRole("button", {
      name: "Show only the outgoing dependencies",
    });
    await expect
      .element(outgoingOnly)
      .toHaveAttribute(
        "title",
        "Show only the outgoing dependencies (leaves Auto)",
      );

    await outgoingOnly.click();
    await expect.poll(() => search().dependency_direction).toBe("outgoing");
    await screen
      .getByRole("button", { name: "Show the incoming dependencies too" })
      .click();
    await expect.poll(() => search().dependency_direction).toBe("both");
    expect(search().dependency_list_direction).toBe("outgoing");
    await expect
      .element(screen.getByRole("tab", { name: "Outgoing dependencies" }))
      .toHaveAttribute("aria-selected", "true");
  });

  it("keeps the hierarchy's open rows on Undo", async () => {
    const screen = await renderStart(`?selected_ids=${idOf(LIB)}`);
    const search = () =>
      screen.router.state.location.search as Record<string, unknown>;
    await screen
      .getByRole("radiogroup", { name: "Directions" })
      .getByRole("radio", { name: "Incoming" })
      .click();
    await expect.poll(() => search().dependency_direction).toBe("incoming");

    // A row opened in the hierarchy since: view state.
    const hierarchy = screen.getByRole("tree", { name: "Hierarchy" });
    const closed = hierarchy.getByRole("button", { name: /^Expand / }).first();
    await expect.element(closed).toBeInTheDocument();
    const before = String(search().expanded_ids);
    await closed.click();
    await expect.poll(() => String(search().expanded_ids)).not.toBe(before);
    const opened = search().expanded_ids;

    await screen.getByRole("button", { name: "Undo" }).click();
    await expect.poll(() => search().dependency_direction).toBe("both");
    await expect.poll(() => search().expanded_ids).toEqual(opened);
  });

  it("undoes a view, named in the tooltip, and leaves the rows opened since as they are", async () => {
    const screen = await renderStart(`?selected_ids=${idOf(LIB)}`);
    const { selection } = pane(screen);
    const top = selection.getByRole("treeitem", { name: LIB });
    const undo = screen.getByRole("button", { name: "Undo" });
    const redo = screen.getByRole("button", { name: "Redo" });
    const search = () =>
      screen.router.state.location.search as Record<string, unknown>;
    await expect.element(undo).toBeDisabled();
    const length = screen.router.history.length;

    // Opening a row is view state: no step.
    await selection.getByRole("button", { name: `Expand ${LIB}` }).click();
    await expect.element(top).toHaveAttribute("aria-expanded", "true");
    expect(screen.router.history.length).toBe(length);
    await expect.element(undo).toBeDisabled();

    // The view is one.
    await screen
      .getByRole("radiogroup", { name: "Directions" })
      .getByRole("radio", { name: "Incoming" })
      .click();
    await expect.poll(() => search().dependency_direction).toBe("incoming");
    await expect
      .element(undo)
      .toHaveAttribute("title", "Undo: Direction: incoming only (Back)");

    await undo.click();
    await expect.poll(() => search().dependency_direction).toBe("both");
    await expect.element(top).toHaveAttribute("aria-expanded", "true");
    await expect
      .element(redo)
      .toHaveAttribute("title", "Redo: Direction: incoming only (Forward)");
    await redo.click();
    await expect.poll(() => search().dependency_direction).toBe("incoming");
    await expect.element(redo).toBeDisabled();
  });

  it("starts with the selection closed in its tree, and keeps it open in the URL until another selection", async () => {
    const screen = await renderStart(`?selected_ids=${idOf(LIB)}`);
    const { selection } = pane(screen);
    const top = selection.getByRole("treeitem", { name: LIB });
    await expect.element(top).toHaveAttribute("aria-expanded", "false");
    expect(screen.router.state.location.search).not.toHaveProperty(
      "selection_expanded_ids",
    );

    await selection.getByRole("button", { name: `Expand ${LIB}` }).click();

    await expect.element(top).toHaveAttribute("aria-expanded", "true");
    await expect
      .poll(() => screen.router.state.location.search)
      .toMatchObject({ selection_expanded_ids: [idOf(LIB)] });
    // The parts stay open below it, for when it opens again.
    await selection.getByRole("button", { name: "Expand order" }).click();
    await selection.getByRole("button", { name: `Collapse ${LIB}` }).click();

    await expect.element(top).toHaveAttribute("aria-expanded", "false");
    await expect
      .element(selection.getByRole("treeitem", { name: "order" }))
      .not.toBeInTheDocument();

    await selection.getByRole("button", { name: `Expand ${LIB}` }).click();
    await expect
      .element(selection.getByRole("treeitem", { name: "OrderService" }))
      .toBeVisible();

    // Another selection: its open rows go.
    await screen.getByRole("button", { name: "Clear selection" }).click();
    await expect
      .poll(() => screen.router.state.location.search)
      .not.toHaveProperty("selection_expanded_ids");
  });

  it("opens with the selection open when the link says so", async () => {
    const screen = await renderStart(
      `?selected_ids=${idOf(LIB)}&selection_expanded_ids=${idOf(LIB)}`,
    );
    const { selection } = pane(screen);
    await expect
      .element(selection.getByRole("treeitem", { name: LIB }))
      .toHaveAttribute("aria-expanded", "true");
  });

  it("takes a group of selected nodes together: the dependencies crossing its border", async () => {
    const [app, lib] = [idOf(APP), idOf(LIB)];
    const screen = await renderStart(`?selected_ids=${app},${lib}`);
    const { usedBy, selection, uses } = pane(screen);

    await expect
      .element(screen.getByRole("heading", { name: "Dependencies of 2 nodes" }))
      .toBeVisible();
    // Both, closed, in the order selected.
    const top = (name: string) =>
      selection.getByRole("treeitem", { name, exact: true });
    await expect.element(top(APP)).toHaveAttribute("aria-expanded", "false");
    await expect.element(top(LIB)).toHaveAttribute("aria-expanded", "false");
    expect(
      selection
        .getByRole("treeitem")
        .elements()
        .filter((row) => row.getAttribute("aria-level") === "1")
        .map((row) => row.getAttribute("aria-label")),
    ).toEqual([APP, LIB]);
    // app → lib is inside the group: nothing outside uses it, and only
    // app's one dependency outside goes out.
    await expect
      .element(
        usedBy.getByText("Nothing outside the selected nodes depends on them."),
      )
      .toBeVisible();
    await screen.getByRole("tab", { name: "Outgoing dependencies" }).click();
    await expect
      .element(
        screen
          .getByRole("region", { name: "Outgoing dependencies" })
          .getByRole("heading"),
      )
      .toMatchTextContent(/^1 dependency/);

    // A used node marks the selected node it is reached from, not the other.
    const used = uses.getByRole("treeitem").first();
    await expect.element(used).toBeVisible();
    const usedName = used.element().getAttribute("aria-label") ?? "";
    await used.getByText(usedName, { exact: true }).click();
    await expect.element(top(APP)).toHaveAttribute("data-connected", "true");
    await expect.element(top(LIB)).not.toHaveAttribute("data-connected");
  });

  it("shows one direction at a time when asked, and goes back to Auto when the selection is cleared", async () => {
    const user = treeIdOf(MODULE);
    const screen = await renderStart(
      `?selected_ids=${idOf(BETA)}&used_by_pick_ids=${user}`,
    );
    const directions = screen.getByRole("radiogroup", { name: "Directions" });
    await expect
      .element(directions.getByRole("radio", { name: "Both" }))
      .toHaveAttribute("aria-checked", "true");
    await expect.element(pane(screen).usedBy).toBeVisible();

    await directions.getByRole("radio", { name: "Outgoing" }).click();

    // The other side's tree and tab go; the list's one tab is a heading.
    await expect
      .element(screen.getByRole("region", { name: "Used by" }))
      .not.toBeInTheDocument();
    await expect.element(pane(screen).uses).toBeVisible();
    await expect
      .element(screen.getByRole("tab", { name: "Incoming dependencies" }))
      .not.toBeInTheDocument();
    await expect
      .element(screen.getByRole("heading", { name: "Outgoing dependencies" }))
      .toBeVisible();
    await expect
      .poll(() => screen.router.state.location.search)
      .toMatchObject({ dependency_direction: "outgoing" });
    // The hidden side's pick stays, for its return.
    expect(String(screen.router.state.location.search.used_by_pick_ids)).toBe(
      user,
    );

    await directions.getByRole("radio", { name: "Incoming" }).click();

    await expect
      .element(screen.getByRole("region", { name: "Uses" }))
      .not.toBeInTheDocument();
    await expect.element(pane(screen).usedBy).toBeVisible();
    await expect
      .element(pane(screen).usedBy.getByRole("treeitem", { selected: true }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("tab", { name: "Outgoing dependencies" }))
      .not.toBeInTheDocument();

    // A chosen view is in the URL, incoming too.
    await expect
      .poll(() => screen.router.state.location.search)
      .toMatchObject({ dependency_direction: "incoming" });

    await directions.getByRole("radio", { name: /^Both/ }).click();
    await expect
      .poll(() => screen.router.state.location.search)
      .toMatchObject({ dependency_direction: "both" });

    // It goes with the selection: Auto again.
    await screen.getByRole("button", { name: "Clear selection" }).click();
    await expect
      .poll(() => screen.router.state.location.search)
      .not.toHaveProperty("selected_ids");
    expect(screen.router.state.location.search).not.toHaveProperty(
      "dependency_direction",
    );
  });

  it("keeps a chosen view without dependencies, and offers the other side", async () => {
    // lib is only used: a chosen outgoing view stays, unchanged in the URL.
    const screen = await renderStart(
      `?selected_ids=${idOf(LIB)}&dependency_direction=outgoing`,
    );
    const list = screen.getByRole("region", { name: "Outgoing dependencies" });
    await expect
      .element(list.getByText("This selection depends on nothing outside it."))
      .toBeVisible();
    expect(screen.router.state.location.search).toMatchObject({
      dependency_direction: "outgoing",
    });

    await list
      .getByRole("button", { name: "Show 13 incoming dependencies" })
      .click();

    await expect
      .poll(() => screen.router.state.location.search)
      .toMatchObject({ dependency_direction: "incoming" });
    await expect.element(pane(screen).usedBy).toBeVisible();
  });
  it("derives the view from the selection until one is chosen", async () => {
    // app only uses: outgoing, and nothing written to the URL.
    const path = [
      MODULE,
      "org.hg.fixture",
      "org.hg.fixture.basic",
      "org.hg.fixture.basic.cycle",
    ].map(treeIdOf);
    const screen = await renderStartByDefault(
      `?selected_ids=${idOf(APP)}&expanded_ids=${path.join(",")}`,
    );
    const directions = screen.getByRole("radiogroup", { name: "Directions" });
    const auto = screen.getByRole("button", { name: "Automatic view" });
    // Auto is on, and the view it shows is the one selected view.
    await expect.element(auto).toHaveAttribute("aria-pressed", "true");
    await expect
      .element(directions.getByRole("radio", { name: /^Outgoing/ }))
      .toHaveAttribute("aria-checked", "true");
    expect(
      directions
        .getByRole("radio")
        .elements()
        .filter((radio) => radio.getAttribute("aria-checked") === "true"),
    ).toHaveLength(1);
    expect(screen.router.state.location.search).not.toHaveProperty(
      "dependency_direction",
    );
    await expect.element(pane(screen).uses).toBeVisible();
    await expect
      .element(screen.getByRole("region", { name: "Used by" }))
      .not.toBeInTheDocument();
    await expect
      .element(directions.getByRole("radio", { name: /^Outgoing/ }))
      .toHaveAttribute(
        "title",
        expect.stringContaining("Click to keep this view for every node."),
      );

    // beta is used and uses: both.
    await screen
      .getByRole("tree", { name: "Hierarchy" })
      .getByRole("treeitem", { name: "beta", exact: true })
      .getByText("beta", { exact: true })
      .click();
    await expect
      .poll(() => String(screen.router.state.location.search.selected_ids))
      .toBe(idOf(BETA));
    // Auto stays on, the selected view follows: both.
    await expect.element(auto).toHaveAttribute("aria-pressed", "true");
    await expect
      .element(directions.getByRole("radio", { name: "Both", exact: true }))
      .toHaveAttribute("aria-checked", "true");
    await expect
      .element(directions.getByRole("radio", { name: /^Outgoing/ }))
      .toHaveAttribute("aria-checked", "false");
    await expect.element(pane(screen).usedBy).toBeVisible();
    expect(screen.router.state.location.search).not.toHaveProperty(
      "dependency_direction",
    );
  });

  it("turns Auto on and off; a view's segment keeps it", async () => {
    // Incoming chosen; beta's automatic view is both.
    const screen = await renderStartByDefault(
      `?selected_ids=${idOf(BETA)}&dependency_direction=incoming`,
    );
    const search = () =>
      screen.router.state.location.search as Record<string, unknown>;
    const directions = screen.getByRole("radiogroup", { name: "Directions" });
    const incoming = directions.getByRole("radio", { name: /^Incoming/ });
    const both = directions.getByRole("radio", { name: "Both", exact: true });
    const auto = screen.getByRole("button", { name: "Automatic view" });
    await expect.element(incoming).toHaveAttribute("aria-checked", "true");
    await expect.element(auto).toHaveAttribute("aria-pressed", "false");
    await expect
      .element(auto)
      .toHaveAttribute(
        "title",
        expect.stringContaining("Click to let the selection choose again."),
      );

    // On: the selection decides, and the view it shows is selected.
    await auto.click();
    await expect
      .poll(() => search())
      .not.toHaveProperty("dependency_direction");
    await expect.element(auto).toHaveAttribute("aria-pressed", "true");
    await expect.element(both).toHaveAttribute("aria-checked", "true");
    await expect.element(incoming).toHaveAttribute("aria-checked", "false");
    await expect
      .element(auto)
      .toHaveAttribute(
        "title",
        expect.stringContaining("Click to keep the view shown for every node."),
      );

    // Off: the view shown stays, now chosen.
    await auto.click();
    await expect.poll(() => search().dependency_direction).toBe("both");
    await expect.element(auto).toHaveAttribute("aria-pressed", "false");
    await expect.element(both).toHaveAttribute("aria-checked", "true");

    // The shown view's segment keeps it, too.
    await auto.click();
    await expect
      .poll(() => search())
      .not.toHaveProperty("dependency_direction");
    await both.click();
    await expect.poll(() => search().dependency_direction).toBe("both");
    await expect.element(both).toHaveAttribute("aria-checked", "true");
    await expect.element(auto).toHaveAttribute("aria-pressed", "false");
  });

  it("derives incoming for a selection that is only used, and for one without dependencies", async () => {
    for (const id of [idOf(LIB), idOf(ISOLATED)]) {
      const screen = await renderStartByDefault(`?selected_ids=${id}`);
      const directions = screen.getByRole("radiogroup", {
        name: "Directions",
      });
      await expect
        .element(screen.getByRole("button", { name: "Automatic view" }))
        .toHaveAttribute("aria-pressed", "true");
      await expect
        .element(directions.getByRole("radio", { name: /^Incoming/ }))
        .toHaveAttribute("aria-checked", "true");
      await screen.unmount();
    }
  });

  it("names the views in words with their counts, and keeps the hidden side's column", async () => {
    // Incoming chosen: beta's automatic view is both, as it is used and uses.
    const screen = await renderStartByDefault(
      `?selected_ids=${idOf(BETA)}&dependency_direction=incoming`,
    );
    const directions = screen.getByRole("radiogroup", { name: "Directions" });
    await expect
      .element(
        directions.getByRole("radio", { name: "Incoming, 1 dependency" }),
      )
      .toHaveAttribute("aria-checked", "true");
    await expect
      .element(directions.getByRole("radio", { name: "Both", exact: true }))
      .toBeVisible();
    await expect
      .element(
        directions.getByRole("radio", { name: "Outgoing, 1 dependency" }),
      )
      .toBeVisible();

    // Incoming: the Uses column stays, its heading muted, no tree.
    const show = screen.getByRole("button", {
      name: "Show Uses, 1 dependency",
    });
    await expect.element(show).toMatchTextContent("Uses");
    await expect
      .element(screen.getByRole("tree", { name: "Uses" }))
      .not.toBeInTheDocument();
    await show.click();

    await expect
      .poll(() => screen.router.state.location.search)
      .toMatchObject({ dependency_direction: "both" });
    await expect.element(pane(screen).uses).toBeVisible();
    await expect.element(show).not.toBeInTheDocument();

    // Outgoing: the same for Used by.
    await directions.getByRole("radio", { name: /^Outgoing/ }).click();
    await expect
      .element(
        screen.getByRole("button", { name: "Show Used by, 1 dependency" }),
      )
      .toBeVisible();
  });

  it("doesn't mark a node that holds the selection as in a cycle with it", async () => {
    const screen = await renderStart(`?selected_ids=${idOf(BETA)}`);
    const { usedBy, uses } = pane(screen);
    await openCycle(usedBy);
    await openCycle(uses);

    // alpha uses beta, beta uses gamma: the rows above beta are in both
    // trees for its siblings' sake, which is no cycle with beta.
    for (const tree of [usedBy, uses]) {
      for (const name of ["fixture-app", "org.hg.fixture", "basic", "cycle"]) {
        await expect
          .element(tree.getByRole("treeitem", { name, exact: true }))
          .not.toHaveAttribute(
            "aria-description",
            expect.stringContaining("in a cycle"),
          );
      }
    }
  });

  it("shows only the incoming dependencies without a direction in the URL", async () => {
    const screen = await renderStartByDefault(`?selected_ids=${idOf(LIB)}`);
    const directions = screen.getByRole("radiogroup", { name: "Directions" });

    await expect
      .element(screen.getByRole("button", { name: "Automatic view" }))
      .toHaveAttribute("aria-pressed", "true");
    await expect
      .element(directions.getByRole("radio", { name: /^Incoming/ }))
      .toHaveAttribute("aria-checked", "true");
    await expect.element(pane(screen).usedBy).toBeVisible();
    await expect
      .element(screen.getByRole("region", { name: "Uses" }))
      .not.toBeInTheDocument();
  });

  it("moves between the directions with the arrow keys, one tab stop for the three", async () => {
    const screen = await renderStart(`?selected_ids=${idOf(BETA)}`);
    const directions = screen.getByRole("radiogroup", { name: "Directions" });
    const radio = (name: string) => directions.getByRole("radio", { name });
    await expect.element(radio("Both")).toHaveAttribute("tabindex", "0");
    await expect.element(radio("Incoming")).toHaveAttribute("tabindex", "-1");
    await expect.element(radio("Outgoing")).toHaveAttribute("tabindex", "-1");

    (radio("Both").element() as HTMLElement).focus();
    await userEvent.keyboard("{ArrowRight}");

    await expect
      .element(radio("Outgoing"))
      .toHaveAttribute("aria-checked", "true");
    await expect.element(radio("Outgoing")).toHaveFocus();
    await expect.element(radio("Outgoing")).toHaveAttribute("tabindex", "0");

    // Around the end, to the start; Auto isn't one of them.
    await userEvent.keyboard("{ArrowRight}");
    await expect
      .element(radio("Incoming"))
      .toHaveAttribute("aria-checked", "true");
    await expect.element(radio("Incoming")).toHaveFocus();
    await expect
      .element(screen.getByRole("button", { name: "Automatic view" }))
      .toHaveAttribute("aria-pressed", "false");
    await userEvent.keyboard("{End}");
    await expect
      .element(radio("Outgoing"))
      .toHaveAttribute("aria-checked", "true");
    await userEvent.keyboard("{Home}");
    await expect
      .element(radio("Incoming"))
      .toHaveAttribute("aria-checked", "true");
  });

  it("shows what a picked node connects to in the other trees and the lists", async () => {
    const screen = await renderStart(
      `?selected_ids=${idOf(LIB)}&selection_expanded_ids=${idOf(LIB)}`,
    );
    const { usedBy, selection, incoming } = pane(screen);

    // A user: the list keeps only its dependencies.
    await openWeb(usedBy);
    const controller = usedBy.getByRole("treeitem", {
      name: "OrderController",
    });
    await controller.click();
    await expect.element(controller).toHaveAttribute("aria-selected", "true");
    // The count of the set without the picks after it, one chip for the
    // picks, which names no node: its title does.
    await expect
      .element(incoming.getByRole("heading"))
      .toMatchTextContent(/^3 of 13 dependencies · /);
    // 13: the set without the picks, as the direction switch counts it.
    await expect
      .element(
        screen
          .getByRole("radiogroup", { name: "Directions" })
          .getByRole("radio", { name: "Incoming, 13 dependencies" }),
      )
      .toBeVisible();
    const picksChip = (n: number) =>
      incoming.getByRole("button", {
        // One by its name (WP3), several by their number.
        name:
          n === 1
            ? /^Pick: .* narrows the incoming dependencies$/
            : `${n} picks narrow the incoming dependencies`,
      });
    await expect
      .element(picksChip(1))
      .toMatchTextContent("Pick:OrderController(Used by)");
    await expect
      .element(picksChip(1))
      .toHaveAttribute("title", "Used by: OrderController");
    await expect
      .poll(() => screen.router.state.location.search)
      .toHaveProperty("used_by_pick_ids");
    // The selection stays complete: the parts it uses are in bold.
    await expect
      .element(selection.getByRole("treeitem", { name: "order" }))
      .toHaveAttribute("data-connected", "true");
    await expect
      .element(selection.getByRole("treeitem", { name: "audit" }))
      .not.toHaveAttribute("data-connected");

    // And a part of the selection: the dependencies between the two.
    await selection.getByRole("button", { name: "Expand order" }).click();
    await selection
      .getByRole("treeitem", { name: "Order", exact: true })
      .click();
    await expect
      .element(incoming.getByRole("heading"))
      .toMatchTextContent(/^1 of 13 dependencies · /);
    await expect
      .element(picksChip(2))
      .toHaveAttribute("title", "Used by: OrderController\nSelection: Order");
    await expect
      .poll(() => screen.router.state.location.search)
      .toHaveProperty("selection_pick_ids");
    // "Used by" stays complete: what uses the part is in bold.
    await expect
      .element(usedBy.getByRole("treeitem", { name: "OrderController" }))
      .toHaveAttribute("data-connected", "true");
    await expect
      .element(usedBy.getByRole("treeitem", { name: "CustomerController" }))
      .not.toHaveAttribute("data-connected");

    // Picking the user again drops it: everything that uses Order.
    await controller.click();
    await expect
      .element(incoming.getByRole("heading"))
      .toMatchTextContent(/^3 of 13 dependencies · /);
    await expect
      .element(picksChip(1))
      .toHaveAttribute("title", "Selection: Order");
    await expect
      .element(usedBy.getByRole("treeitem", { name: "OrderController" }))
      .toHaveAttribute("aria-selected", "false");
  });

  it("drops a pick from its chip over the list", async () => {
    const order = treeIdOf(`${LIB}.order.Order`);
    const screen = await renderStart(
      `?selected_ids=${idOf(LIB)}&selection_pick_ids=${order}`,
    );
    const { incoming } = pane(screen);

    await incoming.getByRole("button", { name: "Drop the pick" }).click();

    await expect
      .poll(() => screen.router.state.location.search)
      .not.toHaveProperty("selection_pick_ids");
    await expect
      .element(incoming.getByRole("heading"))
      .toMatchTextContent(/^13 dependencies · /);
  });

  it("keeps each tree's open rows in the URL, so a link restores them", async () => {
    const module = treeIdOf(MODULE);
    const screen = await renderStart(`?selected_ids=${idOf(APP)}`);
    const { uses } = pane(screen);

    await uses.getByRole("button", { name: "Expand fixture-app" }).click();

    await expect
      .poll(() => screen.router.state.location.search)
      .toHaveProperty("uses_expanded_ids", [module]);
    await expect
      .element(uses.getByRole("treeitem", { name: "fixture-app" }))
      .toHaveAttribute("aria-expanded", "true");

    await uses.getByRole("button", { name: "Collapse fixture-app" }).click();

    await expect
      .poll(() => screen.router.state.location.search)
      .not.toHaveProperty("uses_expanded_ids");
  });

  it("opens the rows the URL names", async () => {
    const screen = await renderStart(
      `?selected_ids=${idOf(LIB)}&used_by_expanded_ids=${treeIdOf(MODULE)}`,
    );
    const { usedBy } = pane(screen);

    await expect
      .element(usedBy.getByRole("treeitem", { name: "fixture-app" }))
      .toHaveAttribute("aria-expanded", "true");
  });

  it("expands and collapses a row with everything in it from its menu", async () => {
    const screen = await renderStart(`?selected_ids=${idOf(APP)}`);
    const { uses } = pane(screen);

    await uses
      .getByRole("treeitem", { name: "fixture-app" })
      .getByText("fixture-app", { exact: true })
      .click({ button: "right" });
    await screen.getByRole("menuitem", { name: "Expand all" }).click();

    // Opened down to the types.
    await expect
      .element(uses.getByRole("treeitem", { name: "order", exact: true }))
      .toHaveAttribute("aria-expanded", "true");
    await expect
      .poll(() => screen.router.state.location.search.uses_expanded_ids)
      .toContain(treeIdOf(MODULE));

    await uses
      .getByRole("treeitem", { name: "fixture-app" })
      .getByText("fixture-app", { exact: true })
      .click({ button: "right" });
    await screen.getByRole("menuitem", { name: "Collapse all" }).click();

    await expect
      .element(uses.getByRole("treeitem", { name: "fixture-app" }))
      .toHaveAttribute("aria-expanded", "false");
    await expect
      .poll(() => screen.router.state.location.search)
      .not.toHaveProperty("uses_expanded_ids");
  });

  it("makes a part the selection from the Selection tree's menu, and shows it in the hierarchy", async () => {
    const screen = await renderStart(
      `?selected_ids=${idOf(MODULE)}&selection_expanded_ids=${idOf(MODULE)}`,
    );
    const { selection } = pane(screen);
    await selection
      .getByRole("button", { name: "Expand org.hg.fixture" })
      .click();
    await selection.getByRole("button", { name: "Expand locations" }).click();

    await selection
      .getByRole("treeitem", { name: "app", exact: true })
      .getByText("app", { exact: true })
      .click({ button: "right" });
    await screen.getByRole("menuitem", { name: "Select" }).click();

    await expect
      .poll(() => String(screen.router.state.location.search.selected_ids))
      .toBe(idOf(APP));
    // The hierarchy tree opens down to it and selects it.
    await expect
      .element(
        screen
          .getByRole("tree", { name: "Hierarchy" })
          .getByRole("treeitem", { name: "app", exact: true }),
      )
      .toHaveAttribute("aria-selected", "true");
    await expect
      .element(pane(screen).selection.getByRole("treeitem", { name: APP }))
      .toBeVisible();
  });

  it("makes a row of a side the selection from its menu, a jump Back returns from", async () => {
    const screen = await renderStart(`?selected_ids=${idOf(LIB)}`);
    const { usedBy } = pane(screen);

    await usedBy
      .getByRole("treeitem", { name: "fixture-app" })
      .getByText("fixture-app", { exact: true })
      .click({ button: "right" });
    // Focus first, then the way to ignore nodes, Select after the Expand
    // items, Copy last.
    await expect.element(screen.getByRole("menuitem").first()).toBeVisible();
    expect(
      screen
        .getByRole("menuitem")
        .elements()
        .map((item) => item.textContent),
    ).toEqual([
      "Focus",
      "Ignore nodes…/",
      "Expand all",
      "Collapse all",
      "Select",
      "Copy",
    ]);
    await screen.getByRole("menuitem", { name: "Select" }).click();

    await expect
      .poll(() => String(screen.router.state.location.search.selected_ids))
      .toBe(idOf(MODULE));
    await expect
      .element(
        screen
          .getByRole("tree", { name: "Hierarchy" })
          .getByRole("treeitem", { name: "fixture-app", exact: true }),
      )
      .toHaveAttribute("aria-selected", "true");

    // Back: the previous selection.
    screen.router.history.back();
    await expect
      .poll(() => String(screen.router.state.location.search.selected_ids))
      .toBe(idOf(LIB));
  });

  it("fades in the trees what the list's selected line doesn't run through", async () => {
    const screen = await renderStart(
      `?selected_ids=${idOf(LIB)}&selection_expanded_ids=${idOf(LIB)}`,
    );
    const { usedBy, selection, incoming } = pane(screen);
    // A faded row's name says why in its tooltip.
    const faded = (row: Locator) =>
      row.element().querySelector("[title*='selected line']") !== null;
    const module = usedBy.getByRole("treeitem", { name: "fixture-app" });
    const parts = ["audit", "customer", "order", "report"].map((name) =>
      selection.getByRole("treeitem", { name, exact: true }),
    );
    await expect.element(parts[3]).toBeVisible();
    expect(parts.some(faded)).toBe(false);

    await incoming.getByRole("button", { name: "Expand fixture-app" }).click();
    const row = incoming.getByRole("row", { name: /^OrderController,/ });
    const click = () =>
      row.getByText("OrderController", { exact: true }).click();
    await click();

    // The line is selected; its user and the rows above it stay dark, the
    // parts it doesn't use fade.
    await expect.element(row).toHaveAttribute("aria-selected", "true");
    await expect.poll(() => parts.some(faded)).toBe(true);
    expect(parts.every(faded)).toBe(false);
    expect(faded(module)).toBe(false);
    await openWeb(usedBy);
    await expect
      .element(usedBy.getByRole("treeitem", { name: "OrderController" }))
      .toBeVisible();
    expect(
      faded(usedBy.getByRole("treeitem", { name: "OrderController" })),
    ).toBe(false);

    // A click on it again unselects it: nothing fades.
    await click();
    await expect.element(row).toHaveAttribute("aria-selected", "false");
    await expect.poll(() => parts.some(faded)).toBe(false);
    // So does Esc, before the page steps back: the selection stays.
    await click();
    await expect.poll(() => parts.some(faded)).toBe(true);
    await userEvent.keyboard("{Escape}");
    await expect.element(row).toHaveAttribute("aria-selected", "false");
    await expect.poll(() => parts.some(faded)).toBe(false);
    expect(String(screen.router.state.location.search.selected_ids)).toBe(
      idOf(LIB),
    );

    // The other tab's list has no selected line.
    await click();
    await expect.poll(() => parts.some(faded)).toBe(true);
    await screen.getByRole("tab", { name: "Outgoing dependencies" }).click();
    await expect.poll(() => parts.some(faded)).toBe(false);
  });

  it("offers Focus, Pick in the trees and Copy in the list's menus, no Select or Ignore", async () => {
    const screen = await renderStart(`?selected_ids=${idOf(LIB)}`);
    const { incoming } = pane(screen);
    const group = incoming.getByRole("row", { name: /^fixture-app: / });
    await incoming.getByRole("button", { name: "Expand fixture-app" }).click();
    const menuItems = () =>
      screen
        .getByRole("menuitem")
        .elements()
        .map((item) => item.textContent);

    // A type's row.
    const row = incoming.getByRole("row", { name: /^OrderController,/ });
    await row.getByText("OrderController", { exact: true }).click({
      button: "right",
    });
    await expect.element(screen.getByRole("menuitem").first()).toBeVisible();
    expect(menuItems()).toEqual(["Focus", "Pick in the trees", "Copy"]);
    await userEvent.keyboard("{Escape}");

    // A dependency line.
    await row.getByRole("button", { name: "Expand OrderController" }).click();
    await incoming
      .getByRole("row", { name: /^uses Order,/ })
      .getByText("Order", { exact: true })
      .click({ button: "right" });
    await expect.element(screen.getByRole("menuitem").first()).toBeVisible();
    expect(menuItems()).toEqual(["Focus", "Pick in the trees", "Copy"]);
    await userEvent.keyboard("{Escape}");

    // A group that is a node.
    await group.getByText("fixture-app", { exact: true }).click({
      button: "right",
    });
    await expect.element(screen.getByRole("menuitem").first()).toBeVisible();
    expect(menuItems()).toEqual(["Focus", "Pick in the trees"]);
  });

  it("offers no Select for the selection itself", async () => {
    const screen = await renderStart(`?selected_ids=${idOf(LIB)}`);
    const { selection } = pane(screen);

    await selection
      .getByRole("treeitem", { name: LIB })
      .getByText(LIB, { exact: true })
      .first()
      .click({ button: "right" });

    await expect
      .element(screen.getByRole("menuitem", { name: "Select" }))
      .toHaveAttribute("data-disabled");
  });

  it("greys what isn't connected to a pick in another tree, and explains it in the pane's ?", async () => {
    const order = treeIdOf(`${LIB}.order.Order`);
    const screen = await renderStart(
      `?selected_ids=${idOf(LIB)}&selection_pick_ids=${order}`,
    );
    const { usedBy } = pane(screen);
    await usedBy.getByRole("button", { name: "Expand fixture-app" }).click();

    // Connected rows stay as they are, the others fade; none bold.
    const rows = () =>
      Array.from(
        usedBy.element().querySelectorAll<HTMLElement>("[role=treeitem] > div"),
      );
    await expect.poll(() => rows().length).toBeGreaterThan(0);
    for (const row of rows()) {
      const connected =
        row.parentElement?.getAttribute("data-connected") === "true";
      expect(row.classList.contains("opacity-35")).toBe(!connected);
      expect(row.querySelector(".font-semibold")).toBeNull();
    }
    // No legend over the trees: it is in the pane's ?.
    await expect
      .element(screen.getByText(/aren't connected to it are faded/))
      .not.toBeInTheDocument();
    await screen.getByRole("button", { name: "Gestures" }).last().click();
    await expect
      .element(screen.getByText(/aren't connected to it are faded/))
      .toBeVisible();
  });

  it("keeps the parts connected to a pick on either side dark, with both sides picked (#96)", async () => {
    // `gamma` uses `alpha`, `beta` uses `gamma`.
    const gamma = treeIdOf("org.hg.fixture.basic.cycle.gamma");
    const screen = await renderStart(
      `?selected_ids=${treeIdOf(ALPHA)},${idOf(BETA)}&used_by_pick_ids=${gamma}&uses_pick_ids=${gamma}`,
    );
    const { selection } = pane(screen);
    const top = (name: string) =>
      selection.getByRole("treeitem", { name, exact: true }).first();

    // Each selected node is connected to one side only: both stay dark.
    for (const name of [ALPHA, BETA]) {
      await expect.element(top(name)).toHaveAttribute("data-connected", "true");
    }
  });

  it("opens a linked pick's tree down to it", async () => {
    const order = treeIdOf(`${LIB}.order.Order`);
    const screen = await renderStart(
      `?selected_ids=${idOf(LIB)}&selection_pick_ids=${order}`,
    );
    const { selection } = pane(screen);

    await expect
      .element(selection.getByRole("treeitem", { name: "Order", exact: true }))
      .toHaveAttribute("aria-selected", "true");
    await expect
      .element(selection.getByRole("treeitem", { name: "order", exact: true }))
      .toHaveAttribute("aria-expanded", "true");
  });

  it("opens a linked pick down to the types behind the dependency, and keeps the open rows in the URL", async () => {
    // `basic` holds what beta uses two levels down: cycle › gamma.
    const basic = treeIdOf("org.hg.fixture.basic");
    const cycle = treeIdOf("org.hg.fixture.basic.cycle");
    const screen = await renderStart(
      `?selected_ids=${idOf(BETA)}&dependency_direction=outgoing&uses_pick_ids=${basic}`,
    );
    const { uses } = pane(screen);

    await expect
      .element(uses.getByRole("treeitem", { name: "basic", exact: true }))
      .toHaveAttribute("aria-selected", "true");
    await expect
      .element(uses.getByRole("treeitem", { name: "gamma", exact: true }))
      .toBeVisible();
    await expect
      .poll(() =>
        (
          (screen.router.state.location.search.uses_expanded_ids ??
            []) as unknown[]
        ).map(String),
      )
      .toEqual(expect.arrayContaining([basic, cycle]));
  });

  it("keeps a linked pick's tree as the link's open rows say", async () => {
    const basic = treeIdOf("org.hg.fixture.basic");
    const module = treeIdOf(MODULE);
    const screen = await renderStart(
      `?selected_ids=${idOf(BETA)}&dependency_direction=outgoing&uses_pick_ids=${basic}&uses_expanded_ids=${module}`,
    );
    const { uses } = pane(screen);

    await expect
      .element(uses.getByRole("treeitem", { name: "org.hg.fixture" }))
      .toHaveAttribute("aria-expanded", "false");
    expect(
      (screen.router.state.location.search.uses_expanded_ids as unknown[]).map(
        String,
      ),
    ).toEqual([module]);
  });

  it("marks a closed row that hides the pick, and opens it down to the pick from its menu", async () => {
    const order = treeIdOf(`${LIB}.order.Order`);
    const screen = await renderStart(
      `?selected_ids=${idOf(LIB)}&selection_pick_ids=${order}`,
    );
    const { selection } = pane(screen);
    const orderPackage = () =>
      selection.getByRole("treeitem", { name: "order", exact: true });
    await expect
      .element(orderPackage())
      .toHaveAttribute("aria-expanded", "true");
    await expect.element(orderPackage()).not.toHaveAttribute("data-holds-pick");

    await selection.getByRole("button", { name: "Collapse order" }).click();

    // Still the filter, out of sight: the row it is in says so.
    expect(String(screen.router.state.location.search.selection_pick_ids)).toBe(
      order,
    );
    await expect.element(orderPackage()).toHaveAttribute("data-holds-pick");
    await expect
      .element(orderPackage())
      .toHaveAccessibleDescription(/contains the picked node/);

    // Closing the row above moves the mark up to it.
    const top = selection.getByRole("treeitem", { name: LIB });
    await selection.getByRole("button", { name: `Collapse ${LIB}` }).click();
    await expect.element(top).toHaveAttribute("data-holds-pick");

    await top.getByText(LIB, { exact: true }).click({ button: "right" });
    await screen.getByRole("menuitem", { name: "Reveal the pick" }).click();

    await expect
      .element(selection.getByRole("treeitem", { name: "Order", exact: true }))
      .toHaveAttribute("aria-selected", "true");
    await expect.element(top).not.toHaveAttribute("data-holds-pick");
    await expect.element(orderPackage()).not.toHaveAttribute("data-holds-pick");
  });

  it("opens the list's tab of the side a node is picked on", async () => {
    const screen = await renderStart(`?selected_ids=${idOf(BETA)}`);
    const { uses } = pane(screen);
    await openCycle(uses);
    await uses.getByRole("treeitem", { name: "gamma" }).click();

    await expect
      .poll(() => screen.router.state.location.search)
      .toHaveProperty("dependency_list_direction", "outgoing");
    await expect
      .element(screen.getByRole("tab", { name: "Outgoing dependencies" }))
      .toHaveAttribute("aria-selected", "true");
  });

  it("keeps the picks of both sides: a pick in Used by leaves those in Uses (WP2, D4)", async () => {
    const used = treeIdOf("org.hg.fixture.basic.cycle.gamma.CycleC");
    const part = treeIdOf(`${BETA}.CycleB`);
    const screen = await renderStart(
      `?selected_ids=${idOf(BETA)}&uses_pick_ids=${used}&selection_pick_ids=${part}`,
    );
    const { usedBy } = pane(screen);
    await openCycle(usedBy);

    await usedBy.getByRole("treeitem", { name: "alpha" }).click();

    await expect
      .poll(() => screen.router.state.location.search)
      .toHaveProperty("used_by_pick_ids");
    const search = screen.router.state.location.search;
    expect(String(search.uses_pick_ids)).toBe(used);
    // The part belongs to both directions and stays.
    expect(search).toHaveProperty("selection_pick_ids");
  });

  it("names a lone pick in its chip, and points to what narrows only the other tab (WP3)", async () => {
    const used = treeIdOf("org.hg.fixture.basic.cycle.gamma.CycleC");
    const screen = await renderStart(
      `?selected_ids=${idOf(BETA)}&uses_pick_ids=${used}`,
    );
    const search = () =>
      screen.router.state.location.search as Record<string, unknown>;
    // Incoming, the first tab: the Uses pick doesn't narrow it. No chip,
    // and a link to where it does.
    const incoming = screen.getByRole("region", {
      name: "Incoming dependencies",
    });
    const elsewhere = incoming.getByRole("button", {
      name: "+1 pick on Outgoing",
    });
    await expect.element(elsewhere).toBeVisible();
    await expect
      .element(incoming.getByRole("button", { name: /narrows? the/ }))
      .not.toBeInTheDocument();

    await elsewhere.click();
    await expect
      .poll(() => search().dependency_list_direction)
      .toBe("outgoing");
    // Outgoing: the pick by name and tree.
    const chip = screen
      .getByRole("region", { name: "Outgoing dependencies" })
      .getByRole("button", {
        name: "Pick: CycleC (Uses) narrows the outgoing dependencies",
      });
    await expect.element(chip).toMatchTextContent("Pick:CycleC(Uses)");
  });

  it("resets the view in one step, keeping the selection, and Undo brings it back (WP7)", async () => {
    const used = treeIdOf("org.hg.fixture.basic.cycle.gamma.CycleC");
    const screen = await renderStart(
      `?selected_ids=${idOf(BETA)}&uses_pick_ids=${used}&dependency_direction=outgoing`,
    );
    const search = () =>
      screen.router.state.location.search as Record<string, unknown>;
    const reset = screen.getByRole("button", { name: "Reset view" });
    await expect
      .element(reset)
      .toHaveAttribute(
        "title",
        "Reset view: clears 1 pick and the outgoing view",
      );

    await reset.click();
    await expect.poll(() => search().uses_pick_ids).toBeUndefined();
    expect(search().dependency_direction).toBeUndefined();
    expect(search().selected_ids).toEqual([idOf(BETA)]);
    await expect.element(reset).not.toBeInTheDocument();

    // One step back: all of it again.
    screen.router.history.back();
    await expect.poll(() => String(search().uses_pick_ids)).toBe(used);
    expect(search().dependency_direction).toBe("outgoing");
    await expect.element(reset).toBeVisible();

    // Clearing the selection takes it away, the direction back to Auto.
    await screen.getByRole("button", { name: "Clear selection" }).click();
    await expect.poll(() => search().selected_ids).toBeUndefined();
    expect(search().dependency_direction).toBeUndefined();
    await expect.element(reset).not.toBeInTheDocument();
  });

  it("focuses the three trees on their picks from a row's menu, the row picked with them", async () => {
    const used = treeIdOf("org.hg.fixture.basic.cycle.gamma.CycleC");
    const screen = await renderStart(
      `?selected_ids=${idOf(BETA)}&uses_pick_ids=${used}`,
    );
    const { usedBy } = pane(screen);
    await openCycle(usedBy);
    const search = () =>
      screen.router.state.location.search as Record<string, unknown>;
    const alpha = usedBy.getByRole("treeitem", { name: "alpha", exact: true });
    await expect.element(alpha).toBeVisible();

    // Not picked: the row joins the picks, and Used by and Uses narrow to
    // theirs; the Selection tree, without picks, stays whole.
    await alpha.getByText("alpha", { exact: true }).click({ button: "right" });
    await screen
      .getByRole("menuitem", { name: "Focus on the 2 picked", exact: true })
      .click();
    await expect.poll(() => search().used_by_focus_ids).toBeDefined();
    // alpha, now Used by's one pick, and its Focus.
    expect(search().used_by_pick_ids).toHaveLength(1);
    expect(search().used_by_focus_ids).toEqual(search().used_by_pick_ids);
    expect(String(search().uses_focus_ids)).toBe(used);
    expect(String(search().uses_pick_ids)).toBe(used);
    expect(search().selection_focus_ids).toBeUndefined();
    await expect
      .element(screen.getByRole("button", { name: "Undo" }))
      .toHaveAttribute("title", "Undo: Focus on the 2 picked (Back)");
  });

  it("adds to a tree's picks with ⌘-click, and keeps both sides (#96)", async () => {
    const used = treeIdOf("org.hg.fixture.basic.cycle.gamma.CycleC");
    const screen = await renderStart(
      `?selected_ids=${idOf(BETA)}&uses_pick_ids=${used}`,
    );
    const { usedBy } = pane(screen);
    await openCycle(usedBy);
    const row = (name: string) =>
      usedBy.getByRole("treeitem", { name, exact: true });
    // A click on the name: a row holds its open children.
    const name = (text: string) =>
      row(text).getByText(text, { exact: true }).first();
    await expect.element(row("alpha")).toBeVisible();
    const search = () =>
      screen.router.state.location.search as Record<string, unknown>;

    await name("alpha").click({ modifiers: ["Meta"] });

    await expect.poll(() => search().used_by_pick_ids).toHaveLength(1);
    // ⌘ keeps the other side's picks.
    expect(String(search().uses_pick_ids)).toBe(used);
    await expect.element(row("alpha")).toHaveAttribute("aria-selected", "true");

    // A pick above or below another in the same tree replaces it.
    const alpha = String(search().used_by_pick_ids);
    await name("cycle").click({ modifiers: ["Meta"] });
    await expect.poll(() => String(search().used_by_pick_ids)).not.toBe(alpha);
    expect(search().used_by_pick_ids).toHaveLength(1);
    await expect
      .element(row("alpha"))
      .not.toHaveAttribute("aria-selected", "true");

    // A plain click picks alone in its tree; the other side's stay.
    await name("alpha").click();
    await expect.poll(() => String(search().used_by_pick_ids)).toBe(alpha);
    expect(String(search().uses_pick_ids)).toBe(used);
  });

  it("narrows the list to several picks in a tree, one chip for the picks (#96, #99)", async () => {
    const screen = await renderStart(`?selected_ids=${idOf(LIB)}`);
    const { usedBy, incoming } = pane(screen);
    await openWeb(usedBy);
    const row = (name: string) =>
      usedBy.getByRole("treeitem", { name, exact: true });
    const search = () =>
      screen.router.state.location.search as Record<string, unknown>;
    const chip = (n: number) =>
      incoming.getByRole("button", {
        // One by its name (WP3), several by their number.
        name:
          n === 1
            ? /^Pick: .* narrows the incoming dependencies$/
            : `${n} picks narrow the incoming dependencies`,
      });

    await row("OrderController").click();
    await expect.element(chip(1)).toBeVisible();
    await row("CustomerController").click({ modifiers: ["Meta"] });

    await expect
      .element(row("OrderController"))
      .toHaveAttribute("aria-selected", "true");
    await expect
      .element(row("CustomerController"))
      .toHaveAttribute("aria-selected", "true");
    await expect.poll(() => search().used_by_pick_ids).toHaveLength(2);
    // One chip: a number and a noun; its title names the picks by tree.
    const label = chip(2);
    await expect.element(label).toMatchTextContent("2picks");
    await expect.element(label).toHaveAttribute("aria-haspopup", "dialog");
    await expect
      .element(label)
      .toHaveAttribute("title", "Used by: OrderController, CustomerController");
    await expect
      .element(incoming.getByRole("button", { name: "Drop the 2 picks" }))
      .toHaveAttribute("title", "Drop these picks");

    // A picked row's menu acts on all the picked rows.
    await row("OrderController")
      .getByText("OrderController", { exact: true })
      .click({ button: "right" });
    for (const name of ["Select the 2 picked", "Focus on the 2 picked"]) {
      await expect
        .element(screen.getByRole("menuitem", { name, exact: true }))
        .toBeVisible();
    }
    await userEvent.keyboard("{Escape}");

    // The list: a section per tree, a row per pick in the URL's order.
    await label.click();
    await expect.element(label).toHaveAttribute("aria-expanded", "true");
    const list = screen.getByRole("dialog", { name: "Picks" });
    const section = list.getByRole("region", { name: "Used by" });
    await expect.element(section).toBeVisible();
    expect(
      section
        .getByRole("listitem")
        .elements()
        .map((item) => item.textContent),
    ).toEqual(["OrderController", "CustomerController"]);
    await expect
      .element(list.getByRole("button", { name: "Drop all" }))
      .toBeVisible();
    // Esc closes the list, nothing else.
    await userEvent.keyboard("{Escape}");
    await expect.element(list).not.toBeInTheDocument();
    expect(search().used_by_pick_ids).toHaveLength(2);
    expect(search()).toHaveProperty("selected_ids");

    // A pick left: the list stays open, the chip counts one.
    await label.click();
    await list.getByRole("button", { name: "Drop OrderController" }).click();
    await expect.poll(() => search().used_by_pick_ids).toHaveLength(1);
    await expect.element(list).toBeVisible();
    await expect.element(chip(1)).toBeVisible();
    await expect
      .element(row("CustomerController"))
      .toHaveAttribute("aria-selected", "true");
    await expect
      .element(row("OrderController"))
      .toHaveAttribute("aria-selected", "false");

    // The last one: the list closes, the chip goes.
    await list.getByRole("button", { name: "Drop CustomerController" }).click();
    await expect.poll(() => search()).not.toHaveProperty("used_by_pick_ids");
    await expect.element(list).not.toBeInTheDocument();
    await expect.element(chip(1)).not.toBeInTheDocument();
  });

  it("drops the picks of the list's two trees from the chip, the third tree's stay", async () => {
    // Only the incoming side shows; the Uses pick waits in the URL.
    const user = treeIdOf(`${WEB}.OrderController`);
    const order = treeIdOf(`${LIB}.order.Order`);
    const used = "4400363846879942";
    const screen = await renderStart(
      `?selected_ids=${idOf(LIB)}&dependency_direction=incoming&used_by_pick_ids=${user}&selection_pick_ids=${order}&uses_pick_ids=${used}`,
    );
    const list = screen.getByRole("region", { name: "Incoming dependencies" });
    const search = () =>
      screen.router.state.location.search as Record<string, unknown>;
    // The Uses pick doesn't narrow this list: not counted.
    await expect
      .element(
        list.getByRole("button", {
          name: "2 picks narrow the incoming dependencies",
        }),
      )
      .toBeVisible();

    await list.getByRole("button", { name: "Drop the 2 picks" }).click();

    await expect.poll(() => search()).not.toHaveProperty("used_by_pick_ids");
    expect(search()).not.toHaveProperty("selection_pick_ids");
    expect(search().uses_pick_ids).toEqual([used]);
  });

  it("steps back with Esc: the picks first, then the selection", async () => {
    const order = treeIdOf(`${LIB}.order.Order`);
    const screen = await renderStart(
      `?selected_ids=${idOf(LIB)}&selection_pick_ids=${order}`,
    );
    const { incoming } = pane(screen);
    const search = () =>
      screen.router.state.location.search as Record<string, unknown>;
    const clear = screen.getByRole("button", { name: "Clear selection" });
    await expect
      .element(incoming.getByRole("button", { name: "Drop the pick" }))
      .toBeVisible();
    await expect.element(clear).toHaveAttribute("title", "Clear selection");

    await userEvent.keyboard("{Escape}");
    await expect.poll(() => search()).not.toHaveProperty("selection_pick_ids");
    expect(search()).toHaveProperty("selected_ids");
    expect(search().dependency_direction).toBe("both");
    await expect
      .element(clear)
      .toHaveAttribute("title", "Clear selection (Esc)");

    await userEvent.keyboard("{Escape}");
    await expect.poll(() => search()).not.toHaveProperty("selected_ids");
  });

  it("orders each level as the hierarchy tree does, External Types last", async () => {
    const screen = await renderStart(`?selected_ids=${idOf(APP)}`);
    const { uses } = pane(screen);

    // The module first, External Types after it, with no separator.
    const top = uses.getByRole("treeitem", {
      name: /^(fixture-app|External Types)$/,
    });
    await expect.element(top.nth(1)).toBeVisible();
    expect(top.elements().map((row) => row.getAttribute("aria-label"))).toEqual(
      ["fixture-app", "External Types"],
    );
    await expect.element(top.nth(1)).not.toHaveClass("border-t");
  });

  it("orders the selection's parts in dependency order, not by name", async () => {
    const screen = await renderStart(
      `?selected_ids=${idOf(LIB)}&selection_expanded_ids=${idOf(LIB)}`,
    );
    const { selection } = pane(screen);

    const parts = selection
      .getByRole("group")
      .first()
      .getByRole("treeitem", { name: /^(audit|customer|order|report)$/ });
    await expect.element(parts.nth(3)).toBeVisible();
    expect(
      parts.elements().map((row) => row.getAttribute("aria-label")),
    ).toEqual(["report", "order", "customer", "audit"]);
  });

  it("leaves out the parts that take no part in the dependencies", async () => {
    const screen = await renderStart(
      `?selected_ids=${idOf(MODULE)}&selection_expanded_ids=${idOf(MODULE)}`,
    );
    const { selection } = pane(screen);

    await selection
      .getByRole("button", { name: "Expand org.hg.fixture" })
      .click();
    await selection.getByRole("button", { name: "Expand basic" }).click();

    // `jdk` uses the JDK; `isolated` has no dependency outside the module.
    await expect
      .element(selection.getByRole("treeitem", { name: "jdk" }))
      .toBeVisible();
    await expect
      .element(selection.getByRole("treeitem", { name: "isolated" }))
      .not.toBeInTheDocument();
  });

  it("says what each tree holds in its title's tooltip, not under it", async () => {
    // One side shown: its heading is a label with the long explanation.
    const screen = await renderStart(
      `?selected_ids=${idOf(LIB)}&dependency_direction=incoming`,
    );
    const { usedBy } = pane(screen);
    const holds = `The nodes outside ${LIB} whose types depend on types in ${LIB}.`;

    await expect.element(usedBy).toHaveAttribute("aria-description", holds);
    await expect.element(usedBy.getByTitle(holds)).toBeVisible();
    await expect
      .element(usedBy.getByText(`depends on ${LIB}`))
      .not.toBeInTheDocument();
  });

  it("shows one direction from its arrow, and both again from the muted one; the headings are labels", async () => {
    const screen = await renderStart(`?selected_ids=${idOf(BETA)}`);
    const { usedBy, uses } = pane(screen);
    // The headings hide nothing.
    await expect.element(usedBy.getByRole("heading")).toBeVisible();
    expect(
      usedBy.getByRole("button", { name: "Used by", exact: true }).elements(),
    ).toHaveLength(0);
    expect(
      uses.getByRole("button", { name: "Uses", exact: true }).elements(),
    ).toHaveLength(0);

    await screen
      .getByRole("button", { name: "Show only the outgoing dependencies" })
      .click();
    await expect
      .poll(() => screen.router.state.location.search)
      .toMatchObject({ dependency_direction: "outgoing" });
    // Outgoing's own arrow is only an arrow now.
    expect(
      screen
        .getByRole("button", { name: /^Show only the outgoing/ })
        .elements(),
    ).toHaveLength(0);

    await screen
      .getByRole("button", { name: "Show the incoming dependencies too" })
      .click();
    await expect
      .poll(() => screen.router.state.location.search)
      .toMatchObject({ dependency_direction: "both" });

    await screen
      .getByRole("button", { name: "Show only the incoming dependencies" })
      .click();
    await expect
      .poll(() => screen.router.state.location.search)
      .toMatchObject({ dependency_direction: "incoming" });
    // The muted heading shows both too.
    await screen.getByRole("button", { name: /^Show Uses/ }).click();
    await expect
      .poll(() => screen.router.state.location.search)
      .toMatchObject({ dependency_direction: "both" });
  });

  it("names the selection in the pane's title", async () => {
    const screen = await renderStart(`?selected_ids=${idOf(LIB)}`);

    await expect
      .element(screen.getByRole("heading", { name: `Dependencies of ${LIB}` }))
      .toBeVisible();
  });

  it("counts next to each row of the sides how many of the selection's dependencies it holds", async () => {
    const screen = await renderStart(
      `?selected_ids=${idOf(LIB)}&selection_expanded_ids=${idOf(LIB)}`,
    );
    const { usedBy, selection } = pane(screen);

    // All 13 of lib's incoming dependencies come from the module.
    const module = usedBy.getByRole("treeitem", { name: "fixture-app" });
    await expect.element(module).toMatchTextContent(/13$/);
    expect(countsOf(module.element())).toEqual([]);
    await expect
      .element(module)
      .toHaveAttribute(
        "aria-description",
        expect.stringMatching(/^13 dependencies, \d+ references/),
      );
    // The Selection tree counts too: the selection's side of the same set.
    await expect
      .element(selection.getByRole("treeitem", { name: LIB }))
      .toHaveAttribute(
        "aria-description",
        expect.stringMatching(/^13 dependencies, \d+ references/),
      );
    // With both directions shown, incoming and outgoing apart.
    const report = selection.getByRole("treeitem", { name: "report" });
    await expect.element(report).toBeVisible();
    expect(countsOf(report.element())).toEqual([
      { column: "in", value: "2", subtle: false },
      { column: "out", value: "0", subtle: true },
    ]);
    await expect
      .element(report)
      .toHaveAttribute("aria-description", "2 dependencies, 4 references");
  });

  it("copies a row's names and its type's paths from the row's Copy submenu", async () => {
    const writeText = vi
      .spyOn(navigator.clipboard, "writeText")
      .mockResolvedValue(undefined);
    onTestFinished(() => writeText.mockRestore());
    const screen = await renderStart(
      `?selected_ids=${idOf(LIB)}&selection_expanded_ids=${idOf(LIB)}`,
    );
    const { selection } = pane(screen);
    await selection.getByRole("button", { name: "Expand order" }).click();
    const service = selection.getByRole("treeitem", { name: "OrderService" });
    await expect.element(service).toBeVisible();

    rightClick(service.getByText("OrderService", { exact: true }).element());
    expect(await copyEntry(screen, "Fully qualified name")).toBe(
      `${LIB}.order.OrderService`,
    );
    expect(writeText).toHaveBeenLastCalledWith(`${LIB}.order.OrderService`);

    // Where the server found the file: below the workspace (recorded as
    // `/fixture-app`), its source root and the repository root.
    const file = `${LIB.replaceAll(".", "/")}/order/OrderService.java`;
    rightClick(service.getByText("OrderService", { exact: true }).element());
    expect(await copyEntry(screen, "Absolute path")).toBe(
      `/fixture-app/src/main/java/${file}`,
    );
    rightClick(service.getByText("OrderService", { exact: true }).element());
    expect(await copyEntry(screen, "Path from source root")).toBe(file);
    rightClick(service.getByText("OrderService", { exact: true }).element());
    expect(await copyEntry(screen, "Path from repository root")).toBe(
      `examples/fixture-app/src/main/java/${file}`,
    );
    expect(writeText).toHaveBeenLastCalledWith(
      `examples/fixture-app/src/main/java/${file}`,
    );

    // Its path from the graph root, as the hierarchy tree names the levels.
    rightClick(service.getByText("OrderService", { exact: true }).element());
    expect(await copyEntry(screen, "Path from graph root")).toBe(
      "fixture-app › org.hg.fixture › locations › lib › order › OrderService",
    );
  });

  it("copies a listed dependency from its row's Copy submenu", async () => {
    const writeText = vi
      .spyOn(navigator.clipboard, "writeText")
      .mockResolvedValue(undefined);
    onTestFinished(() => writeText.mockRestore());
    const screen = await renderStart(`?selected_ids=${idOf(LIB)}`);
    const dependency = `${WEB}.OrderController → ${LIB}.order.OrderService`;
    const { incoming } = pane(screen);
    await incoming.getByRole("button", { name: "Expand fixture-app" }).click();
    await incoming
      .getByRole("button", { name: "Expand OrderController" })
      .click();
    const line = incoming.getByRole("row", { name: /^uses OrderService, 4 / });
    await expect.element(line).toBeVisible();

    rightClick(line.element());
    expect(await copyEntry(screen, "Dependency")).toBe(dependency);
    expect(writeText).toHaveBeenLastCalledWith(dependency);
  });
});

describe("DependencyTrees, the Selection tree's counts", () => {
  it("shows incoming and outgoing apart under `in` and `out` with both directions shown", async () => {
    const screen = await renderStart(`?selected_ids=${idOf(APP)}`);
    const { selection } = pane(screen);

    const top = selection.getByRole("treeitem", { name: APP });
    await expect.element(top).toBeVisible();
    await expect
      .poll(() => countsOf(top.element()).map((count) => count.column))
      .toEqual(["in", "out"]);
    expect(
      Array.from(
        selection.element().querySelectorAll("[aria-hidden] > [data-count]"),
      ).map((label) => label.textContent),
    ).toEqual(["in", "out"]);
    // Each column as wide as the widest of its numbers and its label, for
    // the labels' cells and the numbers' alike.
    const label = selection
      .element()
      .querySelector(
        '[aria-hidden] > [data-count="out"] > [data-count-content]',
      );
    await expect
      .poll(() =>
        top
          .element()
          .closest<HTMLElement>(".overflow-auto")
          ?.style.getPropertyValue("--count-out"),
      )
      .toBe(`${Math.ceil(label?.getBoundingClientRect().width ?? 0)}px`);
  });

  it("shows one number without labels with one direction shown", async () => {
    const screen = await renderStart(
      `?selected_ids=${idOf(LIB)}&dependency_direction=incoming`,
    );
    const { selection } = pane(screen);

    const top = selection.getByRole("treeitem", { name: LIB });
    await expect.element(top).toMatchTextContent(new RegExp(`^${LIB}13`));
    expect(selection.element().querySelectorAll("[data-count]")).toHaveLength(
      0,
    );
  });

  it("draws ignoring with the struck-through eye, the edit mode's field with a magnifier, and the funnel for the kinds only (#106, WP5)", async () => {
    const screen = await renderStart(`?selected_ids=${idOf(LIB)}`);
    const usedBy = screen.getByRole("region", { name: "Used by" });
    const button = usedBy.getByRole("button", { name: /Ignore nodes/ }).first();
    await expect.element(button).toBeInTheDocument();
    expect(button.element().querySelector("svg.lucide-eye-off")).not.toBeNull();

    // The row's `Ignore` and `Ignore nodes…` carry the same icon.
    await usedBy.getByRole("treeitem").first().getByText(/./).first().click({
      button: "right",
    });
    const ignoreNodes = screen.getByRole("menuitem", {
      name: /^Ignore nodes…/,
    });
    await expect.element(ignoreNodes).toBeVisible();
    expect(
      ignoreNodes.element().querySelector("svg.lucide-eye-off"),
    ).not.toBeNull();
    await ignoreNodes.click();

    const field = screen.getByRole("textbox", {
      name: "Find in the Used by tree",
    });
    await expect.element(field).toBeVisible();
    expect(
      field.element().parentElement?.querySelector("svg.lucide-search"),
    ).not.toBeNull();
    // The only funnels left: the kinds button's.
    const funnels = Array.from(
      document.querySelectorAll("svg.lucide-funnel"),
    ).map((svg) => svg.closest("button")?.getAttribute("aria-label") ?? "");
    expect(funnels.every((label) => /kind/i.test(label))).toBe(true);
  });

  it("keeps `/` in a dependency column for its edit mode, not the hierarchy's search (#106)", async () => {
    const screen = await renderStart(`?selected_ids=${idOf(LIB)}`);
    const usedBy = screen.getByRole("tree", { name: "Used by" });
    await expect.element(usedBy.getByRole("treeitem").first()).toBeVisible();
    // A row's control in Used by takes the focus.
    usedBy
      .element()
      .querySelector<HTMLElement>("button, [tabindex='0']")
      ?.focus();

    await userEvent.keyboard("/");

    await expect
      .element(
        screen.getByRole("textbox", { name: "Find in the Used by tree" }),
      )
      .toHaveFocus();
    expect(
      screen
        .getByRole("combobox", { name: "Search in the hierarchy" })
        .elements(),
    ).toHaveLength(0);
  });
});

// The search (#104): the terms the recording covers.
describe("DependencyTrees, the search", () => {
  const field = (screen: StartRender, tree: string) =>
    screen.getByRole("combobox", { name: `Search in ${tree}` });
  const button = (screen: StartRender, tree: string) =>
    screen.getByRole("button", { name: `Search in ${tree}` });
  const found = (screen: StartRender, tree: string) =>
    screen.getByRole("tree", { name: `Found in ${tree}` });
  const tree = (screen: StartRender, name: string) =>
    screen.getByRole("tree", { name, exact: true });
  const searchFor = async (screen: StartRender, name: string, text: string) => {
    await button(screen, name).click();
    await expect.element(field(screen, name)).toHaveFocus();
    await field(screen, name).fill(text);
  };
  const rowsOf = (screen: StartRender, name: string) =>
    found(screen, name)
      .getByRole("treeitem")
      .elements()
      .map((row) => [
        Number(row.getAttribute("aria-level")),
        row.getAttribute("aria-label"),
        row.hasAttribute("data-match"),
      ]);
  const search = (screen: StartRender) =>
    screen.router.state.location.search as Record<string, unknown>;

  it("finds the rows of Used by, under the rows above them, and changes nothing in the tree", async () => {
    const screen = await renderStart(`?selected_ids=${idOf(LIB)}`);
    await expect
      .element(tree(screen, "Used by").getByRole("treeitem").first())
      .toBeVisible();
    const before = tree(screen, "Used by").element().innerHTML;
    const url = screen.router.state.location.href;

    await searchFor(screen, "Used by", "contr");

    await expect.element(found(screen, "Used by")).toBeVisible();
    expect(rowsOf(screen, "Used by")).toEqual([
      [1, "fixture-app", false],
      [2, "org.hg.fixture", false],
      [3, "locations", false],
      [4, "app", false],
      [5, "web", false],
      [6, "ReportController", true],
      [6, "OrderController", true],
      [6, "CustomerController", true],
    ]);
    await expect.element(screen.getByText("3 matches").first()).toBeVisible();
    expect(tree(screen, "Used by").element().innerHTML).toBe(before);
    expect(screen.router.state.location.href).toBe(url);
  });

  it("picks the hit with Enter, in one step: opened down to, focused and marked", async () => {
    const screen = await renderStart(`?selected_ids=${idOf(LIB)}`);
    await searchFor(screen, "Used by", "contr");
    await expect.element(found(screen, "Used by")).toBeVisible();

    await userEvent.keyboard("{ArrowDown}{Enter}");

    const order = treeIdOf(`${WEB}.OrderController`);
    const row = tree(screen, "Used by").getByRole("treeitem", {
      name: "OrderController",
      exact: true,
    });
    await expect.element(row).toHaveFocus();
    await expect.element(row).toHaveAttribute("aria-selected", "true");
    await expect.element(field(screen, "Used by")).not.toBeInTheDocument();
    expect(row.element().querySelector("mark")?.textContent).toBe("Contr");
    expect(search(screen).used_by_expanded_ids).toHaveLength(5);
    expect(String(search(screen).used_by_pick_ids)).toBe(order);
    expect(String(search(screen).selected_ids)).toBe(idOf(LIB));

    // Found again, it stays picked.
    await searchFor(screen, "Used by", "contr");
    await expect.element(found(screen, "Used by")).toBeVisible();
    await found(screen, "Used by")
      .getByRole("treeitem", { name: "OrderController", exact: true })
      .click();
    await expect.element(row).toHaveFocus();
    expect(String(search(screen).used_by_pick_ids)).toBe(order);

    // The mark goes with the focus, the pick stays.
    (row.element() as HTMLElement).blur();
    await expect.poll(() => row.element().querySelector("mark")).toBeNull();
    await expect.element(row).toHaveAttribute("aria-selected", "true");

    // One step back drops the pick and nothing else.
    screen.router.history.back();
    await expect.poll(() => search(screen).used_by_pick_ids).toBeUndefined();
    expect(String(search(screen).selected_ids)).toBe(idOf(LIB));
  });

  it("finds rows of the Selection, the selected node on top", async () => {
    const screen = await renderStart(`?selected_ids=${idOf(LIB)}`);
    await searchFor(screen, "Selection", "order");
    await expect.element(found(screen, "Selection")).toBeVisible();

    expect(rowsOf(screen, "Selection")).toEqual([
      [1, LIB, false],
      [2, "order", true],
      [3, "OrderService", true],
      [3, "detail", true],
      [4, "OrderLine", true],
      [3, "Order", true],
    ]);
    // The best hit: the package named like the term.
    await userEvent.keyboard("{Enter}");
    await expect
      .element(
        tree(screen, "Selection").getByRole("treeitem", {
          name: "order",
          exact: true,
        }),
      )
      .toHaveFocus();
    expect(search(screen).selection_expanded_ids).toHaveLength(1);
  });

  it("finds rows of Uses, and goes to a clicked row", async () => {
    const screen = await renderStart(`?selected_ids=${idOf(BETA)}`);
    await searchFor(screen, "Uses", "gamma");
    await expect.element(found(screen, "Uses")).toBeVisible();

    await found(screen, "Uses")
      .getByRole("treeitem", { name: "gamma", exact: true })
      .click();

    await expect
      .element(
        tree(screen, "Uses").getByRole("treeitem", {
          name: "gamma",
          exact: true,
        }),
      )
      .toHaveFocus();
  });

  it("finds only what the filters leave in the tree", async () => {
    const customer = treeIdOf(`${LIB}.customer`);
    // `java` is ignored as in the recorded filter state; `lib` uses nothing.
    const java = markIdOf("java");
    const screen = await renderStart(
      `?selected_ids=${idOf(LIB)}&dependency_kinds=calls&selection_ignored_ids=${customer}&uses_ignored_ids=${java}`,
    );
    await searchFor(screen, "Used by", "contr");
    await expect.element(found(screen, "Used by")).toBeVisible();
    const hits = rowsOf(screen, "Used by").filter(([, , match]) => match);
    expect(hits.map(([, label]) => label)).toEqual([
      "ReportController",
      "OrderController",
    ]);
  });

  it("offers the hierarchy's search for a node that takes no part", async () => {
    const screen = await renderStart(`?selected_ids=${idOf(LIB)}`);
    await searchFor(screen, "Used by", "orderservice");
    await expect
      .element(screen.getByText('No row of Used by contains "orderservice".'))
      .toBeVisible();

    await screen.getByRole("button", { name: "Search the hierarchy" }).click();

    await expect.element(field(screen, "the hierarchy")).toHaveFocus();
    await expect
      .element(field(screen, "the hierarchy"))
      .toHaveValue("orderservice");
    await expect.element(found(screen, "the hierarchy")).toBeVisible();
    await expect.element(field(screen, "Used by")).not.toBeInTheDocument();
  });

  it("opens with ⌘K the search of the tree with the focus, else the hierarchy's, one at a time", async () => {
    const screen = await renderStart(`?selected_ids=${idOf(LIB)}`);
    const row = tree(screen, "Used by").getByRole("treeitem").first();
    await expect.element(row).toBeVisible();
    (row.element() as HTMLElement).focus();

    await userEvent.keyboard("{Meta>}k{/Meta}");
    await expect.element(field(screen, "Used by")).toHaveFocus();

    await button(screen, "Selection").click();
    await expect.element(field(screen, "Selection")).toHaveFocus();
    await expect.element(field(screen, "Used by")).not.toBeInTheDocument();

    await userEvent.keyboard("{Escape}");
    await expect.element(button(screen, "Selection")).toHaveFocus();
    (document.activeElement as HTMLElement).blur();
    await userEvent.keyboard("{Meta>}k{/Meta}");
    await expect.element(field(screen, "the hierarchy")).toHaveFocus();
  });

  it("clears on Esc, then closes, the selection and the picks kept", async () => {
    const screen = await renderStart(`?selected_ids=${idOf(LIB)}`);
    await searchFor(screen, "Used by", "contr");
    await expect.element(found(screen, "Used by")).toBeVisible();
    const url = screen.router.state.location.href;

    await userEvent.keyboard("{Escape}");
    await expect.element(field(screen, "Used by")).toHaveValue("");
    await expect.element(found(screen, "Used by")).not.toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await expect.element(field(screen, "Used by")).not.toBeInTheDocument();
    await expect.element(button(screen, "Used by")).toHaveFocus();
    expect(screen.router.state.location.href).toBe(url);
  });

  it("gives way to the edit mode, and closes with another selection", async () => {
    const screen = await renderStart(`?selected_ids=${idOf(LIB)}`);
    await searchFor(screen, "Used by", "contr");
    await userEvent.keyboard("{Escape}{Escape}/");
    await expect
      .element(
        screen.getByRole("textbox", { name: "Find in the Used by tree" }),
      )
      .toHaveFocus();
    expect(button(screen, "Used by").elements()).toHaveLength(0);

    await searchFor(screen, "Selection", "order");
    await screen.router.navigate({
      to: "/",
      search: { selected_ids: [idOf(BETA)], dependency_direction: "both" },
    } as never);
    await expect
      .element(tree(screen, "Uses").getByRole("treeitem").first())
      .toBeVisible();
    expect(field(screen, "Selection").elements()).toHaveLength(0);
  });

  it("has no search in a column without a tree", async () => {
    const screen = await renderStart(`?selected_ids=${idOf(LIB)}`);
    await expect.element(button(screen, "Used by")).toBeInTheDocument();
    expect(button(screen, "Uses").elements()).toHaveLength(0);
  });
});

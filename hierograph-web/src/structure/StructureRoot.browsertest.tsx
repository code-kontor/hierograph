import { describe, expect, it } from "vitest";

import { AppFrame } from "@/frame/AppFrame";
import type { Screen } from "@/frame/screens";
import structureNodePath from "@/testing/fixtures/StructureNodePath.json";
import { renderWithRouter } from "@/testing/render";

import { StructurePage } from "./StructurePage";

// The structure screen with the hierarchy tree beside the map: the map
// follows the tree's selection, and its root is chosen from a menu
// (docs/structure-root.md).

const SCREENS = [
  { path: "/structure", label: "Structure", needsGraph: true },
] as unknown as Screen[];

function renderMap(search = "") {
  return renderWithRouter(
    <AppFrame screens={SCREENS}>
      <StructurePage />
    </AppFrame>,
    "/structure",
    search,
  );
}

type MapRender = Awaited<ReturnType<typeof renderMap>>;

// A node's id in the scanned hierarchy, by its qualified name (ids are
// stable, see the fixtures' README).
function idOf(text: string): string {
  const entry = structureNodePath.entries.find(
    (candidate) =>
      candidate.variables.view === null &&
      candidate.data.hierarchicalGraph.node.text === text,
  );
  if (!entry) throw new Error(`No node ${text}`);
  return entry.data.hierarchicalGraph.node.id;
}

const MODULE = idOf("io.hierograph.examples:fixture-app:1.0.0");
const FIXTURE = idOf("org.hg.fixture");
const BASIC = idOf("org.hg.fixture.basic");
const CORE = idOf("org.hg.fixture.basic.core");
const CYCLE = idOf("org.hg.fixture.basic.cycle");
const PLAIN = idOf("org.hg.fixture.basic.core.PlainClass");
const CYCLE_MEMBERS = [
  "org.hg.fixture.basic.cycle.alpha",
  "org.hg.fixture.basic.cycle.beta",
  "org.hg.fixture.basic.cycle.gamma",
].map(idOf);

function map(screen: MapRender) {
  return screen.getByRole("tree", { name: "Levelized structure map" });
}

function box(screen: MapRender, label: string) {
  return map(screen).getByRole("treeitem", { name: label, exact: true });
}

function breadcrumb(screen: MapRender) {
  return screen.getByRole("navigation", { name: "Map root" });
}

function searchOf(screen: MapRender) {
  return screen.router.state.location.search as {
    root_id?: string;
    root_cycle_ids?: string[];
    expanded_ids?: string[];
    selected_ids?: string[];
    selected_cycle_ids?: string[];
    selected_id?: string;
  };
}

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

function hierarchy(screen: MapRender) {
  return screen.getByRole("tree", { name: "Hierarchy" });
}

// A node's row in the hierarchy tree, by its label.
function row(screen: MapRender, label: string) {
  return hierarchy(screen)
    .getByRole("treeitem", { name: label, exact: true })
    .getByText(label, { exact: true })
    .first();
}

describe("StructurePage with the hierarchy tree", () => {
  it("shows the whole map without a root, with the tree beside it", async () => {
    const screen = await renderMap();

    await expect.element(hierarchy(screen)).toBeVisible();
    await expect.element(box(screen, "fixture-app")).toBeVisible();
    await expect.element(breadcrumb(screen)).not.toBeInTheDocument();
  });

  it("selects the tree's selection on the map, opened down to it", async () => {
    const screen = await renderMap(`?selected_ids=${PLAIN}`);

    await expect
      .element(box(screen, "PlainClass"))
      .toHaveAttribute("aria-selected", "true");
    // A lone numeric id comes back from the URL as a number.
    expect(String(searchOf(screen).selected_id)).toBe(PLAIN);
    expect(searchOf(screen).expanded_ids?.map(String)).toEqual([
      MODULE,
      FIXTURE,
      BASIC,
      CORE,
    ]);
    expect(searchOf(screen).root_id).toBeUndefined();
  });

  it("follows a click in the tree", async () => {
    const screen = await renderMap(
      `?expanded_ids=${MODULE},${FIXTURE},${BASIC}`,
    );

    await row(screen, "core").click();

    await expect
      .element(box(screen, "core"))
      .toHaveAttribute("aria-selected", "true");
    expect(searchOf(screen).selected_ids).toEqual([CORE]);
  });

  it("opens and closes the same nodes in the tree and on the map", async () => {
    const screen = await renderMap(`?expanded_ids=${MODULE}`);
    const fixture = hierarchy(screen).getByRole("treeitem", {
      name: "org.hg.fixture",
      exact: true,
    });
    await expect.element(fixture).toHaveAttribute("aria-expanded", "false");

    // Expanded in the tree: open on the map.
    await fixture.getByRole("button").first().click();

    await expect
      .element(box(screen, "org.hg.fixture"))
      .toHaveAttribute("aria-expanded", "true");
    await expect.element(box(screen, "basic")).toBeVisible();

    // Collapsed on the map: closed in the tree.
    await box(screen, "fixture-app")
      .getByText("fixture-app", { exact: true })
      .dblClick();

    await expect
      .element(
        hierarchy(screen).getByRole("treeitem", {
          name: "fixture-app",
          exact: true,
        }),
      )
      .toHaveAttribute("aria-expanded", "false");
    expect(searchOf(screen).expanded_ids?.map(String)).toEqual([FIXTURE]);
  });

  it("selects a clicked box in the tree, opened down to it", async () => {
    const screen = await renderMap(`?root_id=${BASIC}`);

    await box(screen, "core").click();

    await expect.poll(() => searchOf(screen).selected_ids).toEqual([CORE]);
    expect(searchOf(screen).expanded_ids?.map(String)).toEqual([
      MODULE,
      FIXTURE,
      BASIC,
    ]);
    await expect
      .element(hierarchy(screen).getByRole("treeitem", { name: "core" }))
      .toHaveAttribute("aria-selected", "true");
  });

  it("shows the structure inside the root, with the way to it", async () => {
    const screen = await renderMap(`?root_id=${BASIC}`);

    await expect.element(box(screen, "core")).toBeVisible();
    await expect.element(box(screen, "cycle")).toBeVisible();
    await expect.element(box(screen, "fixture-app")).not.toBeInTheDocument();
    await expect
      .element(breadcrumb(screen).getByRole("button", { name: "fixture-app" }))
      .toBeVisible();
    await expect
      .element(breadcrumb(screen).getByText("basic", { exact: true }))
      .toHaveAttribute("aria-current", "page");
  });

  it("moves the root up to a selection outside it", async () => {
    const screen = await renderMap(`?root_id=${CYCLE}&selected_ids=${CORE}`);

    await expect.poll(() => String(searchOf(screen).root_id)).toBe(BASIC);
    await expect
      .element(box(screen, "core"))
      .toHaveAttribute("aria-selected", "true");
  });

  it("shows only a cycle as the root, in its tangle", async () => {
    const screen = await renderMap(
      `?root_cycle_ids=${CYCLE_MEMBERS.join(",")}`,
    );

    const tangle = map(screen).getByRole("group", { name: "Tangle" });
    await expect
      .element(tangle.getByRole("treeitem", { name: "alpha" }))
      .toBeVisible();
    await expect
      .element(tangle.getByRole("treeitem", { name: "gamma" }))
      .toBeVisible();
    await expect
      .element(breadcrumb(screen).getByText("cycle").last())
      .toBeVisible();
    await expect
      .poll(
        () => map(screen).element().querySelectorAll("[data-box-id]").length,
      )
      .toBe(3);
  });

  it("goes up the breadcrumb: a step is the root, the first the whole map", async () => {
    const screen = await renderMap(`?root_id=${BASIC}`);

    await breadcrumb(screen)
      .getByRole("button", { name: "org.hg.fixture" })
      .click();

    await expect.poll(() => String(searchOf(screen).root_id)).toBe(FIXTURE);
    await expect.element(box(screen, "basic")).toBeVisible();
    expect(searchOf(screen).selected_ids).toBeUndefined();

    await breadcrumb(screen).getByRole("button", { name: "Structure" }).click();

    await expect.poll(() => searchOf(screen).root_id).toBeUndefined();
    await expect.element(box(screen, "fixture-app")).toBeVisible();
  });

  it("makes a box the root from its menu", async () => {
    const screen = await renderMap(`?root_id=${BASIC}`);
    const cycle = box(screen, "cycle");
    await expect.element(cycle).toBeVisible();

    rightClick(cycle.element());
    await screen
      .getByRole("menuitem", { name: "Show the structure inside" })
      .click();

    await expect.poll(() => String(searchOf(screen).root_id)).toBe(CYCLE);
    await expect.element(box(screen, "alpha")).toBeVisible();
    expect(searchOf(screen).selected_ids).toBeUndefined();
  });

  it("makes a row the root from the tree's menu", async () => {
    const screen = await renderMap(`?expanded_ids=${MODULE},${FIXTURE}`);

    await expect.element(row(screen, "basic")).toBeVisible();
    rightClick(row(screen, "basic").element());
    await screen
      .getByRole("menuitem", { name: "Show the structure inside" })
      .click();

    await expect.poll(() => String(searchOf(screen).root_id)).toBe(BASIC);
    await expect.element(box(screen, "core")).toBeVisible();
  });

  it("makes a cycle the root from its bar's menu", async () => {
    const screen = await renderMap(
      `?expanded_ids=${MODULE},${FIXTURE},${BASIC},${CYCLE}`,
    );
    const bar = () =>
      hierarchy(screen)
        .element()
        .querySelector<HTMLElement>(
          `[data-tree-node="${CYCLE_MEMBERS[0]}"] [data-cycle-bar]`,
        );
    await expect.poll(bar).not.toBeNull();
    const members = (bar()?.dataset.members ?? "").split(",");
    expect([...members].sort()).toEqual([...CYCLE_MEMBERS].sort());
    rightClick(bar() as Element);
    await screen
      .getByRole("menuitem", { name: "Show only this cycle" })
      .click();

    await expect
      .poll(() => searchOf(screen).root_cycle_ids?.map(String))
      .toEqual(members);
    await expect
      .element(map(screen).getByRole("group", { name: "Tangle" }))
      .toBeVisible();
  });
});

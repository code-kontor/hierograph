import { describe, expect, it, onTestFinished } from "vitest";
import { page, userEvent } from "vitest/browser";

import { AppFrame } from "@/frame/AppFrame";
import type { Screen } from "@/frame/screens";
import dependencySet from "@/testing/fixtures/DependencySet.json";
import { renderWithRouter } from "@/testing/render";

import { StartPage } from "./StartPage";

const SCREENS = [
  { path: "/", label: "Dependencies", needsGraph: false },
] as unknown as Screen[];

// The start screen inside the frame, as the app renders it: the frame provides
// the graph scope and checks the hierarchy view.
function renderStart(search = "") {
  return renderWithRouter(
    <AppFrame screens={SCREENS}>
      <StartPage />
    </AppFrame>,
    "/",
    search,
  );
}

describe("StartPage", () => {
  it("shows the hierarchy tree, the dependencies and their list", async () => {
    const screen = await renderStart();

    await expect.element(screen.getByRole("tree")).toBeVisible();
    // Nothing selected yet: says what to do.
    await expect
      .element(
        screen.getByText(
          "Select a node in the hierarchy to see its dependencies.",
        ),
      )
      .toBeVisible();
    await expect
      .element(
        screen.getByText(
          "Select a node in the hierarchy to list its dependencies.",
        ),
      )
      .toBeVisible();
  });

  it("lists the dependency list's gestures in its pane's help", async () => {
    const screen = await renderStart();

    await screen.getByRole("button", { name: "Dependency list help" }).click();

    const help = screen.getByRole("dialog", { name: "Dependency list help" });
    await expect.element(help.getByText("Right-click a row")).toBeVisible();
    await expect
      .element(help.getByText(/narrowed by the picks in the trees/))
      .toBeVisible();
  });

  it("drops the picks in the dependency trees when the selection changes", async () => {
    const lib = dependencySet.entries[0].variables.ids[0];
    const screen = await renderStart(
      `?selected_ids=${lib}&selection_pick_ids=${lib}`,
    );
    await expect.element(screen.getByRole("tree").first()).toBeVisible();

    await screen.getByRole("button", { name: "Clear selection" }).click();

    // The hierarchy tree's open rows stay: the link opened it down to `lib`.
    await expect
      .poll(() => Object.keys(screen.router.state.location.search))
      .toEqual(["expanded_ids"]);
  });

  it("opens the hierarchy down to a linked selection, and keeps the open rows in the URL", async () => {
    const entry = dependencySet.entries.find(
      (candidate) =>
        candidate.variables.ids.length === 1 &&
        candidate.data.hierarchicalGraph.nodes.nodes[0].text ===
          "org.hg.fixture.locations.lib",
    );
    const lib = entry?.variables.ids[0] ?? "";
    const screen = await renderStart(`?selected_ids=${lib}`);
    const tree = screen.getByRole("tree", { name: "Hierarchy" });

    await expect
      .element(tree.getByRole("treeitem", { name: "lib", exact: true }))
      .toHaveAttribute("aria-selected", "true");
    await expect
      .poll(() => screen.router.state.location.search.expanded_ids)
      .toBeDefined();
  });

  it("keeps the hierarchy as a link's open rows say", async () => {
    const lib = dependencySet.entries[0].variables.ids[0];
    const screen = await renderStart(`?selected_ids=${lib}&expanded_ids=1`);
    await expect
      .element(screen.getByRole("tree", { name: "Hierarchy" }))
      .toBeVisible();

    expect(
      (screen.router.state.location.search.expanded_ids as unknown[]).map(
        String,
      ),
    ).toEqual(["1"]);
  });

  it("opens the dependency list's tab the URL names", async () => {
    // Both directions: the default shows only the incoming tab.
    const screen = await renderStart(
      "?dependency_list_direction=outgoing&dependency_direction=both",
    );

    await expect
      .element(screen.getByRole("tab", { name: "Outgoing dependencies" }))
      .toHaveAttribute("aria-selected", "true");
  });

  it("drops the tree's state when another hierarchy view is chosen", async () => {
    const screen = await renderStart("?expanded_ids=1,2");
    await expect.element(screen.getByRole("tree")).toBeVisible();

    await screen.getByRole("button", { name: /^Hierarchy view/ }).click();
    // Clicked near its start: without the stylesheet the menu is wider than
    // the page.
    await screen
      .getByRole("menuitemradio", { name: /^layers/ })
      .click({ position: { x: 8, y: 8 } });

    await expect
      .poll(() => screen.router.state.location.search)
      .toEqual({ view: "layers" });
  });

  it("collapses the hierarchy to a rail on a wide screen, and brings it back", async () => {
    // Wide enough for the side-by-side layout; the split is remembered by
    // the browser, so start from none.
    localStorage.clear();
    await page.viewport(1400, 900);
    onTestFinished(async () => {
      localStorage.clear();
      await page.viewport(414, 896);
    });
    const lib = dependencySet.entries[0].variables.ids[0];
    const screen = await renderStart(`?selected_ids=${lib}`);
    await expect
      .element(screen.getByRole("tree", { name: "Hierarchy" }))
      .toBeVisible();

    await screen
      .getByRole("button", { name: "Collapse the hierarchy" })
      .click();

    await expect
      .element(screen.getByRole("tree", { name: "Hierarchy" }))
      .not.toBeInTheDocument();
    await expect
      .poll(() => screen.router.state.location.search)
      .toHaveProperty("hierarchy_collapsed", true);
    const rail = screen.getByRole("button", { name: "Expand the hierarchy" });
    // The rail names the selection the dependencies are of.
    await expect
      .element(rail.getByTestId("rail-selection"))
      .toMatchTextContent("org.hg.fixture.locations.lib");
    // The dependencies stay.
    await expect
      .element(screen.getByRole("region", { name: "Selection" }))
      .toBeVisible();

    await rail.click();

    await expect
      .element(screen.getByRole("tree", { name: "Hierarchy" }))
      .toBeVisible();
    await expect.element(rail).not.toBeInTheDocument();
    await expect
      .poll(() => screen.router.state.location.search)
      .not.toHaveProperty("hierarchy_collapsed");
  });

  it("opens with the hierarchy collapsed when the URL says so", async () => {
    localStorage.clear();
    await page.viewport(1400, 900);
    onTestFinished(async () => {
      localStorage.clear();
      await page.viewport(414, 896);
    });
    const screen = await renderStart("?hierarchy_collapsed=true");

    await expect
      .element(screen.getByRole("button", { name: "Expand the hierarchy" }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("tree", { name: "Hierarchy" }))
      .not.toBeInTheDocument();
  });

  it("narrows the dependencies to an arc clicked in the hierarchy, and keeps the selection (#95)", async () => {
    const screen = await renderStart();
    for (const name of ["fixture-app", "org.hg.fixture", "basic", "cycle"]) {
      await screen
        .getByRole("treeitem", { name, exact: true })
        .getByRole("button", { name: `Expand ${name}`, exact: true })
        .click();
    }
    const tree = screen.getByRole("tree", { name: "Hierarchy" });
    await expect
      .element(tree.getByRole("treeitem", { name: "gamma", exact: true }))
      .toBeVisible();
    await tree
      .getByRole("treeitem", { name: "beta", exact: true })
      .getByText("beta", { exact: true })
      .first()
      .click();
    const beta = document.querySelector<HTMLElement>('[data-label="beta"]')!
      .dataset.nodeId!;
    const arcOf = (side: "from" | "to") =>
      document.querySelector<SVGGElement>(
        `svg[aria-label="Dependencies"] g[data-${side}="${beta}"]`,
      );
    await expect.poll(() => arcOf("from") !== null).toBe(true);
    const search = () =>
      screen.router.state.location.search as Record<string, unknown>;

    // An outgoing arc: its target picked under Uses.
    const outgoing = arcOf("from")!;
    const click = (arc: SVGGElement) =>
      arc
        .querySelector("[data-arrow-hit]")!
        .dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
    click(outgoing);

    await expect
      .poll(() => String(search().uses_pick_ids))
      .toBe(outgoing.dataset.to);
    expect(String(search().selected_ids)).toBe(beta);
    expect(search().selection_pick_ids).toBeUndefined();
    expect(search().dependency_list_direction).toBe("outgoing");
    await expect.poll(() => arcOf("from")?.dataset.picked).toBe("true");

    // An incoming arc: its source picked under Used by; Uses' pick goes.
    const incoming = arcOf("to")!;
    click(incoming);

    await expect
      .poll(() => String(search().used_by_pick_ids))
      .toBe(incoming.dataset.from);
    expect(search().uses_pick_ids).toBeUndefined();
    expect(String(search().selected_ids)).toBe(beta);

    // Again: the pick goes, the selection stays.
    click(arcOf("to")!);

    await expect.poll(() => search().used_by_pick_ids).toBeUndefined();
    expect(String(search().selected_ids)).toBe(beta);

    // ⌘-click adds arcs (#96): both sides at once, each drawn as picked.
    const add = (arc: SVGGElement) =>
      arc
        .querySelector("[data-arrow-hit]")!
        .dispatchEvent(
          new MouseEvent("click", { bubbles: true, detail: 1, metaKey: true }),
        );
    add(arcOf("from")!);
    await expect.poll(() => arcOf("from")?.dataset.picked).toBe("true");
    add(arcOf("to")!);
    await expect
      .poll(() => String(search().used_by_pick_ids))
      .toBe(arcOf("to")!.dataset.from);
    expect(String(search().uses_pick_ids)).toBe(arcOf("from")!.dataset.to);
    await expect.poll(() => arcOf("to")?.dataset.picked).toBe("true");
    expect(arcOf("from")?.dataset.picked).toBe("true");

    // ⌘ on a picked arc takes it out; the other stays.
    add(arcOf("from")!);
    await expect.poll(() => search().uses_pick_ids).toBeUndefined();
    expect(String(search().used_by_pick_ids)).toBe(arcOf("to")!.dataset.from);
  });

  it("opens the hierarchy's search with ⌘K, the collapsed hierarchy first (#106)", async () => {
    localStorage.clear();
    await page.viewport(1400, 900);
    onTestFinished(async () => {
      localStorage.clear();
      await page.viewport(414, 896);
    });
    const screen = await renderStart("?hierarchy_collapsed=true");
    await expect
      .element(screen.getByRole("button", { name: "Expand the hierarchy" }))
      .toBeVisible();

    await userEvent.keyboard("{Control>}k{/Control}");

    await expect
      .element(
        screen.getByRole("combobox", { name: "Search in the hierarchy" }),
      )
      .toHaveFocus();
    await expect
      .element(screen.getByRole("tree", { name: "Hierarchy" }))
      .toBeVisible();
  });
});

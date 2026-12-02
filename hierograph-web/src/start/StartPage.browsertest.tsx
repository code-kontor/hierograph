import { describe, expect, it, onTestFinished } from "vitest";
import { page } from "vitest/browser";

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
      `?selected_ids=${lib}&selection_pick_id=${lib}`,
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
      .toHaveTextContent("org.hg.fixture.locations.lib");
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
});

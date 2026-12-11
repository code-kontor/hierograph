import "@/index.css";

import { describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";

import { AppFrame } from "@/frame/AppFrame";
import type { Screen } from "@/frame/screens";
import dependencySet from "@/testing/fixtures/DependencySet.json";
import hierarchyTreeChildren from "@/testing/fixtures/HierarchyTreeChildren.json";
import { renderWithRouter } from "@/testing/render";

import { StartPage } from "./StartPage";

// The layout of the dependency list, with the app's styles loaded (the other
// browser tests run without them).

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

// The id of a node of the scanned hierarchy, by its qualified name.
function nodeIdOf(text: string): string {
  for (const entry of hierarchyTreeChildren.entries) {
    if (entry.variables.view !== null) continue;
    const children = entry.data.hierarchicalGraph.node.children as {
      nodes?: { id: string; text: string }[];
      orderedAdjacencyMatrix?: { orderedNodes: { id: string; text: string }[] };
    };
    const nodes =
      children.orderedAdjacencyMatrix?.orderedNodes ?? children.nodes ?? [];
    const node = nodes.find((candidate) => candidate.text === text);
    if (node) return node.id;
  }
  throw new Error(`No node ${text}`);
}

const LIB = "org.hg.fixture.locations.lib";

function renderStart(search: string) {
  return renderWithRouter(
    <AppFrame screens={SCREENS}>
      <StartPage />
    </AppFrame>,
    "/",
    search,
  );
}

// `lib`, both directions, under the filter states the recording has (see
// record-fixtures.ts, `filterStates`): calls only, and an ignored node in
// each tree: a user (`app.web`), a part (`lib.customer`), and one under Uses,
// which `lib` doesn't have (`java`). A chip names a package in full.
const WEB = nodeIdOf("org.hg.fixture.locations.app.web");
const CUSTOMER = nodeIdOf("org.hg.fixture.locations.lib.customer");
const JAVA = nodeIdOf("java");
const ALL_FILTERS = `?selected_ids=${idOf(LIB)}&dependency_direction=both&dependency_kinds=calls&used_by_ignored_ids=${WEB}&selection_ignored_ids=${CUSTOMER}&uses_ignored_ids=${JAVA}`;

describe("DependencyList", () => {
  it("keeps each end of a dependency inside its cell, however narrow", async () => {
    const screen = await renderStart(`?selected_ids=${idOf(LIB)}`);
    const table = screen
      .getByRole("region", { name: "Incoming dependencies" })
      .getByRole("table");
    await expect.element(table).toBeVisible();
    // Too narrow for any end's class name.
    const element = table.element() as HTMLElement;
    element.style.width = "160px";
    await expect
      .poll(() => element.getBoundingClientRect().width)
      .toBeLessThanOrEqual(160);
    const cells = Array.from(
      element.querySelectorAll<HTMLElement>("tbody td:nth-child(-n+2)"),
    ).filter((cell) => cell.textContent !== "");
    expect(cells.length).toBeGreaterThan(0);
    for (const cell of cells) {
      const right = cell.getBoundingClientRect().right;
      for (const part of Array.from(cell.querySelectorAll("span"))) {
        expect(part.getBoundingClientRect().right).toBeLessThanOrEqual(
          right + 0.5,
        );
      }
    }
  });

  it("shows the filters that narrow a tab's list as one chip", async () => {
    const screen = await renderStart(ALL_FILTERS);
    const incoming = screen.getByRole("region", {
      name: "Incoming dependencies",
    });
    const label = incoming.getByRole("button", {
      name: "3 filters on the incoming dependencies",
    });
    await expect.element(label).toMatchTextContent("3filters");
    await expect.element(label).toHaveAttribute("aria-haspopup", "dialog");
    // The title lists them, one a line, as their own chips read.
    await expect
      .poll(() => label.element().getAttribute("title")?.split("\n"))
      .toEqual([
        "Kind: calls",
        "Used by: org.hg.fixture.locations.app.web ignored",
        "Selection: org.hg.fixture.locations.lib.customer ignored",
      ]);
    await expect
      .element(incoming.getByRole("button", { name: "Clear the 3 filters" }))
      .toHaveAttribute("title", "Clear these filters");
    // No chip of its own beside it, and no `Clear filters`.
    await expect
      .element(incoming.getByRole("button", { name: "Drop the kind filter" }))
      .not.toBeInTheDocument();
    await expect
      .element(incoming.getByRole("button", { name: "Clear filters" }))
      .not.toBeInTheDocument();

    // The outgoing list: the kinds and the marks of Selection and Uses.
    await screen.getByRole("tab", { name: "Outgoing dependencies" }).click();
    const outgoing = screen.getByRole("region", {
      name: "Outgoing dependencies",
    });
    const outgoingLabel = outgoing.getByRole("button", {
      name: "3 filters on the outgoing dependencies",
    });
    await expect
      .poll(() => outgoingLabel.element().getAttribute("title")?.split("\n"))
      .toEqual([
        "Kind: calls",
        "Selection: org.hg.fixture.locations.lib.customer ignored",
        "Uses: java ignored",
      ]);
  });

  it("lists the filters and drops one at a time, down to `1 filter`", async () => {
    const screen = await renderStart(ALL_FILTERS);
    const search = () =>
      screen.router.state.location.search as Record<string, unknown>;
    const incoming = screen.getByRole("region", {
      name: "Incoming dependencies",
    });
    const label = (n: number) =>
      incoming.getByRole("button", {
        name: `${n} ${n === 1 ? "filter" : "filters"} on the incoming dependencies`,
      });

    await label(3).click();
    await expect.element(label(3)).toHaveAttribute("aria-expanded", "true");
    const list = screen.getByRole("dialog", { name: "Filters" });
    await expect
      .poll(() =>
        list
          .getByRole("listitem")
          .elements()
          .map((item) => item.textContent),
      )
      .toEqual([
        "Kind:calls",
        "Used by:org.hg.fixture.locations.app.webignored",
        "Selection:org.hg.fixture.locations.lib.customerignored",
      ]);
    await expect
      .element(list.getByRole("button", { name: "Clear all" }))
      .toBeVisible();

    // Two left: the list stays open.
    await list
      .getByRole("button", { name: /^Reset the ignored nodes of Used by/ })
      .click();
    await expect.poll(() => search()).not.toHaveProperty("used_by_ignored_ids");
    await expect.element(label(2)).toBeVisible();
    await expect.element(list).toBeVisible();

    // One left: the same chip, `1 filter`, and its list keeps one row.
    await list
      .getByRole("button", { name: /^Reset the ignored nodes of Selection/ })
      .click();
    await expect
      .poll(() => search())
      .not.toHaveProperty("selection_ignored_ids");
    await expect.element(label(1)).toMatchTextContent("1filter");
    await expect.element(label(1)).toHaveAttribute("title", "Kind: calls");
    await expect
      .element(incoming.getByRole("button", { name: "Clear the filter" }))
      .toHaveAttribute("title", "Clear these filters");
    await expect.element(list).toBeVisible();
    expect(
      list
        .getByRole("listitem")
        .elements()
        .map((item) => item.textContent),
    ).toEqual(["Kind:calls"]);
    // The Uses mark never counted here, and stays.
    expect(search().dependency_kinds).toBe("calls");
    expect(search().uses_ignored_ids).toEqual([JAVA]);
  });

  it("closes the filter list with Esc and nothing else", async () => {
    const screen = await renderStart(ALL_FILTERS);
    const incoming = screen.getByRole("region", {
      name: "Incoming dependencies",
    });
    await incoming
      .getByRole("button", { name: "3 filters on the incoming dependencies" })
      .click();
    const list = screen.getByRole("dialog", { name: "Filters" });
    await expect.element(list).toBeVisible();

    await userEvent.keyboard("{Escape}");

    await expect.element(list).not.toBeInTheDocument();
    expect(screen.router.state.location.search).toMatchObject({
      selected_ids: [idOf(LIB)],
      dependency_kinds: "calls",
    });
  });

  it("clears the filters of its list from the chip, the other side's stay", async () => {
    const screen = await renderStart(ALL_FILTERS);
    const search = () =>
      screen.router.state.location.search as Record<string, unknown>;
    const incoming = screen.getByRole("region", {
      name: "Incoming dependencies",
    });

    await incoming.getByRole("button", { name: "Clear the 3 filters" }).click();

    await expect.poll(() => search()).not.toHaveProperty("dependency_kinds");
    expect(search()).not.toHaveProperty("used_by_ignored_ids");
    expect(search()).not.toHaveProperty("selection_ignored_ids");
    expect(search().uses_ignored_ids).toEqual([JAVA]);
    await expect
      .element(incoming.getByRole("button", { name: /filter/ }))
      .not.toBeInTheDocument();

    // The Uses mark is the outgoing list's one filter.
    await screen.getByRole("tab", { name: "Outgoing dependencies" }).click();
    await expect
      .element(
        screen
          .getByRole("region", { name: "Outgoing dependencies" })
          .getByRole("button", {
            name: "1 filter on the outgoing dependencies",
          }),
      )
      .toHaveAttribute("title", "Uses: java ignored");
  });

  it("clears the filters with the selection from the clear button", async () => {
    const screen = await renderStart(ALL_FILTERS);
    const search = () =>
      screen.router.state.location.search as Record<string, unknown>;
    await expect
      .element(screen.getByRole("button", { name: "Clear selection" }))
      .toBeVisible();

    await screen.getByRole("button", { name: "Clear selection" }).click();

    await expect.poll(() => search()).not.toHaveProperty("selected_ids");
    for (const param of [
      "dependency_kinds",
      "used_by_ignored_ids",
      "selection_ignored_ids",
      "uses_ignored_ids",
    ])
      expect(search()).not.toHaveProperty(param);
    // A view chosen by the user stays: it isn't a filter.
    expect(search().dependency_direction).toBe("both");
  });

  it("clears the filters with the selection on Esc", async () => {
    const screen = await renderStart(ALL_FILTERS);
    const search = () =>
      screen.router.state.location.search as Record<string, unknown>;
    await expect
      .element(
        screen
          .getByRole("region", { name: "Incoming dependencies" })
          .getByRole("button", {
            name: "3 filters on the incoming dependencies",
          }),
      )
      .toBeVisible();

    await userEvent.keyboard("{Escape}");

    await expect.poll(() => search()).not.toHaveProperty("selected_ids");
    expect(search()).not.toHaveProperty("dependency_kinds");
    expect(search()).not.toHaveProperty("used_by_ignored_ids");
    expect(search()).not.toHaveProperty("selection_ignored_ids");
    expect(search()).not.toHaveProperty("uses_ignored_ids");
  });
});

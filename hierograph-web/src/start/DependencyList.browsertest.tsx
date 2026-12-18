import "@/index.css";

import { HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";

import { AppFrame } from "@/frame/AppFrame";
import type { Screen } from "@/frame/screens";
import dependencySet from "@/testing/fixtures/DependencySet.json";
import dependencySetPage from "@/testing/fixtures/DependencySetPage.json";
import hierarchyTreeChildren from "@/testing/fixtures/HierarchyTreeChildren.json";
import { fixtureData, graphqlApi } from "@/testing/msw/handlers";
import { worker } from "@/testing/msw/worker";
import { renderWithRouter } from "@/testing/render";

import { DEPENDENCY_GROUP_LIMIT } from "./queries";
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

// The id of a type at an end of a recorded dependency, by its qualified name.
function typeIdOf(text: string): string {
  const match = new RegExp(
    `"id":\\s*"(\\d+)",\\s*"text":\\s*"${text.replaceAll(".", "\\.")}"`,
  ).exec(JSON.stringify(dependencySetPage, null, 1));
  if (!match) throw new Error(`No type ${text}`);
  return match[1];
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

// The names of the rows of a list, in order.
function rowNames(list: Element): string[] {
  return Array.from(list.querySelectorAll("[role=row][aria-level='2']")).map(
    (row) => (row.getAttribute("aria-label") ?? "").split(",")[0],
  );
}

// The levels of the lines of a list, in order.
function levels(list: Element): (string | null)[] {
  return Array.from(list.querySelectorAll("[role=row][aria-level]")).map(
    (row) => row.getAttribute("aria-level"),
  );
}

describe("DependencyList", () => {
  it("keeps a row's name inside the list, however narrow, and drops the bars", async () => {
    const screen = await renderStart(`?selected_ids=${idOf(LIB)}`);
    const list = screen.getByRole("region", { name: "Incoming dependencies" });
    const grid = list.getByRole("treegrid");
    await expect.element(grid).toBeVisible();
    await list.getByRole("button", { name: "Expand fixture-app" }).click();
    const bar = () =>
      grid
        .element()
        .querySelector<HTMLElement>(
          "[role=row][aria-level='2'] [aria-hidden=true].flex",
        );
    // Wide enough for the bars.
    (list.element() as HTMLElement).style.width = "800px";
    await expect
      .poll(() => bar()?.getBoundingClientRect().width ?? 0)
      .toBeGreaterThan(0);

    // Too narrow for a name with its package.
    (list.element() as HTMLElement).style.width = "300px";
    await expect.poll(() => bar()?.getBoundingClientRect().width ?? 0).toBe(0);
    const right = grid.element().getBoundingClientRect().right;
    for (const row of Array.from(
      grid.element().querySelectorAll("[role=row][aria-level='2']"),
    )) {
      for (const part of Array.from(row.querySelectorAll("span"))) {
        expect(part.getBoundingClientRect().right).toBeLessThanOrEqual(
          right + 0.5,
        );
      }
    }
  });

  it("sorts by the type's name, and back, from the column header", async () => {
    const screen = await renderStart(`?selected_ids=${idOf(LIB)}`);
    const list = screen.getByRole("region", { name: "Incoming dependencies" });
    await expect.element(list.getByRole("treegrid")).toBeVisible();
    await list.getByRole("button", { name: "Expand fixture-app" }).click();
    const names = () => rowNames(list.element());
    expect(names()).toEqual([
      "OrderController",
      "NightlyReportJob",
      "CustomerController",
      "ReportController",
    ]);

    // The header says what the list is of: the selection, as the trees'
    // panel title names it, and the role.
    await expect
      .element(list.getByRole("button", { name: "Sort by type" }))
      .toHaveTextContent("org.hg.fixture.locations.lib← used by");
    await list.getByRole("button", { name: "Sort by type" }).click();
    expect(names()).toEqual([
      "CustomerController",
      "NightlyReportJob",
      "OrderController",
      "ReportController",
    ]);
    await list.getByRole("button", { name: "Type, sorted ascending" }).click();
    expect(names()).toEqual([
      "ReportController",
      "OrderController",
      "NightlyReportJob",
      "CustomerController",
    ]);
    await expect
      .element(list.getByRole("columnheader", { name: /Type/ }))
      .toHaveAttribute("aria-sort", "descending");
  });

  it("groups by target in the incoming list: a row per dependency, none opens (delta 1, D8)", async () => {
    const screen = await renderStart(`?selected_ids=${idOf(LIB)}`);
    const list = screen.getByRole("region", { name: "Incoming dependencies" });
    await expect
      .element(list.getByRole("row", { name: /^fixture-app: / }))
      .toBeVisible();

    await list.getByRole("button", { name: "Group the list: Module" }).click();
    await screen.getByRole("menuitemradio", { name: "Target" }).click();

    // A group per type of the selection, the role in its header.
    const order = list.getByRole("row", { name: /^Order used by: / });
    await expect.element(order).toBeVisible();
    await expect.element(order).toMatchTextContent(/Order← used by/);
    await list
      .getByRole("button", {
        name: "Expand all incoming dependencies",
        exact: true,
      })
      .click();
    // As many rows as the count line has dependencies, none of them opens.
    await expect
      .poll(() => levels(list.element()).filter((level) => level === "2"))
      .toHaveLength(13);
    expect(
      list
        .element()
        .querySelectorAll("[role=row][aria-level='2'][aria-expanded]"),
    ).toHaveLength(0);
  });

  it("groups by package, or not at all, and keeps the choice per list without a URL param", async () => {
    const screen = await renderStart(`?selected_ids=${idOf(LIB)}`);
    const list = screen.getByRole("region", { name: "Incoming dependencies" });
    await expect
      .element(list.getByRole("row", { name: /^fixture-app: / }))
      .toBeVisible();

    await list.getByRole("button", { name: "Group the list: Module" }).click();
    await screen.getByRole("menuitemradio", { name: "Package" }).click();
    await expect
      .element(
        list.getByRole("row", {
          name: /^org\.hg\.fixture\.locations\.app\.web: /,
        }),
      )
      .toHaveAccessibleName(
        "org.hg.fixture.locations.app.web: 9 dependencies, 19 references, 3 types",
      );

    await list.getByRole("button", { name: "Group the list: Package" }).click();
    await screen.getByRole("menuitemradio", { name: "None" }).click();
    await expect
      .poll(() => levels(list.element()))
      .toEqual(["2", "2", "2", "2"]);
    await expect
      .element(list.getByRole("row", { name: /^OrderController,/ }))
      .toMatchTextContent(
        /fixture-app › org\.hg\.fixture\.locations\.app\.web/,
      );
    // In the URL, for this list only.
    const search = () =>
      screen.router.state.location.search as Record<string, unknown>;
    expect(search().incoming_list_grouping).toBe("none");
    expect(search()).not.toHaveProperty("outgoing_list_grouping");
  });

  it("opens with the grouping, the sort and the open groups and rows of the URL", async () => {
    const screen = await renderStart(
      `?selected_ids=${idOf(LIB)}&incoming_list_grouping=package&incoming_list_sort=name_asc&incoming_list_toggled_groups=p:org.hg.fixture.locations.app.web&incoming_list_toggled_ids=${typeIdOf("org.hg.fixture.locations.app.web.OrderController")}`,
    );
    const list = screen.getByRole("region", { name: "Incoming dependencies" });

    await expect
      .element(list.getByRole("button", { name: "Group the list: Package" }))
      .toBeVisible();
    await expect
      .element(list.getByRole("columnheader", { name: /Type/ }))
      .toHaveAttribute("aria-sort", "ascending");
    // The group and the row the link opened.
    await expect
      .element(list.getByRole("row", { name: /^OrderController,/ }))
      .toHaveAttribute("aria-expanded", "true");
    await expect
      .element(list.getByRole("row", { name: /^uses Order, 4 / }))
      .toBeVisible();
  });

  it("moves through the list with the keyboard: down, open, into, back, close", async () => {
    const screen = await renderStart(`?selected_ids=${idOf(LIB)}`);
    const list = screen.getByRole("region", { name: "Incoming dependencies" });
    const group = list.getByRole("row", { name: /^fixture-app: / });
    const row = list.getByRole("row", { name: /^OrderController,/ });
    await expect.element(group).toBeVisible();

    (group.element() as HTMLElement).focus();
    await userEvent.keyboard("{ArrowRight}");
    await expect.element(group).toHaveAttribute("aria-expanded", "true");
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(row).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}");
    await expect.element(row).toHaveAttribute("aria-expanded", "true");
    await userEvent.keyboard("{ArrowRight}");
    await expect
      .element(list.getByRole("row", { name: /^uses Order, 4 / }))
      .toHaveFocus();
    await userEvent.keyboard("{ArrowLeft}");
    await expect.element(row).toHaveFocus();
    await userEvent.keyboard("{ArrowLeft}");
    await expect.element(row).toHaveAttribute("aria-expanded", "false");
    await userEvent.keyboard("{ArrowLeft}");
    await expect.element(group).toHaveFocus();
    await userEvent.keyboard("{ArrowLeft}");
    await expect.element(group).toHaveAttribute("aria-expanded", "false");
    expect(levels(list.element())).toEqual(["1"]);
  });

  it("starts with every group closed; Expand all opens the groups, then the rows, Collapse all the reverse (delta 1, D7)", async () => {
    const screen = await renderStart(`?selected_ids=${idOf(LIB)}`);
    const list = screen.getByRole("region", { name: "Incoming dependencies" });
    await expect.element(list.getByRole("treegrid")).toBeVisible();
    expect(levels(list.element())).toEqual(["1"]);
    const expand = list.getByRole("button", {
      name: "Expand all incoming dependencies",
      exact: true,
    });
    const collapse = list.getByRole("button", {
      name: "Collapse all incoming dependencies",
      exact: true,
    });

    // The groups.
    await expand.click();
    await expect
      .element(list.getByRole("row", { name: /^OrderController,/ }))
      .toHaveAttribute("aria-expanded", "false");
    expect(levels(list.element())).toEqual(["1", "2", "2", "2", "2"]);
    // All groups open: the rows.
    await expand.click();
    await expect
      .element(list.getByRole("row", { name: /^uses Order, 4 / }))
      .toBeVisible();
    expect(new Set(levels(list.element()))).toEqual(new Set(["1", "2", "3"]));

    // The rows, then the groups.
    await collapse.click();
    await expect
      .element(list.getByRole("row", { name: /^OrderController,/ }))
      .toHaveAttribute("aria-expanded", "false");
    expect(levels(list.element())).toEqual(["1", "2", "2", "2", "2"]);
    await collapse.click();
    expect(levels(list.element())).toEqual(["1"]);
  });

  it("lists no set too large to group, and says why and how to narrow it", async () => {
    worker.use(
      graphqlApi.query("DependencySetPage", ({ variables }) => {
        const data = fixtureData("DependencySetPage", "default", {
          ...variables,
          page: 1,
          pageSize: DEPENDENCY_GROUP_LIMIT,
        }) as { hierarchicalGraph: { nodes: Record<string, unknown> } };
        const set = data.hierarchicalGraph.nodes.incomingDependencies as
          | {
              filteredDependencies: {
                dependencyPage: { pageInfo: Record<string, number> };
              };
            }
          | undefined;
        if (set) {
          set.filteredDependencies.dependencyPage.pageInfo = {
            pageNumber: variables.page as number,
            maxPages: 2,
            totalCount: DEPENDENCY_GROUP_LIMIT + 1,
          };
        }
        return HttpResponse.json({ data });
      }),
    );
    const screen = await renderStart(`?selected_ids=${idOf(LIB)}`);
    const list = screen.getByRole("region", { name: "Incoming dependencies" });

    await expect
      .element(
        list.getByText(
          `The ${DEPENDENCY_GROUP_LIMIT + 1} incoming dependencies are too many to list.`,
        ),
      )
      .toBeVisible();
    await expect
      .element(
        list.getByText(
          `The list groups at most ${DEPENDENCY_GROUP_LIMIT} dependencies. Pick or ignore nodes in the trees, or filter by kind, to narrow it.`,
        ),
      )
      .toBeVisible();
    // The count line still counts the set; nothing else to list or group.
    await expect
      .element(
        list.getByText(
          new RegExp(`^${DEPENDENCY_GROUP_LIMIT + 1} dependencies · `),
        ),
      )
      .toBeVisible();
    expect(list.getByRole("table").elements()).toHaveLength(0);
    expect(list.getByRole("treegrid").elements()).toHaveLength(0);
    expect(
      list.getByRole("button", { name: /^Group the list/ }).elements(),
    ).toHaveLength(0);
    expect(
      list.getByRole("button", { name: /^Expand all/ }).elements(),
    ).toHaveLength(0);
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

describe("DependencyList, ignoring from the list's menus", () => {
  // The recorded state before the last of `ALL_FILTERS`: the kind filter,
  // the part and the node under Uses ignored; Used by not yet.
  const WITHOUT_WEB = `?selected_ids=${idOf(LIB)}&dependency_direction=both&dependency_kinds=calls&selection_ignored_ids=${CUSTOMER}&uses_ignored_ids=${JAVA}&incoming_list_grouping=package`;
  const search = (screen: Awaited<ReturnType<typeof renderStart>>) =>
    screen.router.state.location.search as Record<string, unknown>;

  it("ignores a group's package in the tree of the other side", async () => {
    const screen = await renderStart(WITHOUT_WEB);
    const list = screen.getByRole("region", { name: "Incoming dependencies" });
    const group = list.getByRole("row", {
      name: /^org\.hg\.fixture\.locations\.app\.web: /,
    });

    await group
      .getByText("org.hg.fixture.locations.app.web", { exact: true })
      .click({ button: "right" });
    await screen
      .getByRole("menuitem", {
        name: "Ignore org.hg.fixture.locations.app.web",
      })
      .click();

    await expect.poll(() => search(screen).used_by_ignored_ids).toEqual([WEB]);
    await expect.element(group).not.toBeInTheDocument();
  });

  it("ignores all but a type in its tree, as the tree's Ignore others", async () => {
    const screen = await renderStart(`?selected_ids=${idOf(LIB)}`);
    const list = screen.getByRole("region", { name: "Incoming dependencies" });
    await list.getByRole("button", { name: "Expand fixture-app" }).click();

    await list
      .getByRole("row", { name: /^OrderController,/ })
      .getByText("OrderController", { exact: true })
      .click({ button: "right" });
    await screen
      .getByRole("menuitem", { name: "Ignore all but OrderController" })
      .click();

    // Its siblings in app.web, and the siblings of every row above it up
    // to the tree's top, each ignored once.
    await expect
      .poll(() => search(screen).used_by_ignored_ids)
      .toEqual(
        expect.arrayContaining([
          nodeIdOf("org.hg.fixture.locations.app.web.ReportController"),
          nodeIdOf("org.hg.fixture.locations.app.web.CustomerController"),
          nodeIdOf("org.hg.fixture.locations.app.batch.nightly"),
        ]),
      );
    expect(search(screen).used_by_ignored_ids).not.toContain(
      nodeIdOf("org.hg.fixture.locations.app.web.OrderController"),
    );
  });

  it("switches the tree of a row's side into its edit mode", async () => {
    const screen = await renderStart(`?selected_ids=${idOf(LIB)}`);
    const list = screen.getByRole("region", { name: "Incoming dependencies" });
    await list.getByRole("button", { name: "Expand fixture-app" }).click();

    await list
      .getByRole("row", { name: /^OrderController,/ })
      .getByText("OrderController", { exact: true })
      .click({ button: "right" });
    await screen
      .getByRole("menuitem", { name: "Ignore nodes in Used by…" })
      .click();

    await expect
      .element(
        screen.getByRole("textbox", { name: "Find in the Used by tree" }),
      )
      .toBeVisible();
  });

  it("offers both ends of a dependency, the selection's in the Selection tree", async () => {
    const screen = await renderStart(`?selected_ids=${idOf(LIB)}`);
    const list = screen.getByRole("region", { name: "Incoming dependencies" });
    await list.getByRole("button", { name: "Expand fixture-app" }).click();
    const row = list.getByRole("row", { name: /^OrderController,/ });
    await row.getByRole("button", { name: "Expand OrderController" }).click();

    await list
      .getByRole("row", { name: /^uses Order,/ })
      .getByText("Order", { exact: true })
      .click({ button: "right" });

    for (const name of [
      "Ignore Order",
      "Ignore all but Order",
      "Ignore OrderController",
      "Ignore all but OrderController",
      "Ignore nodes in Selection…",
      "Ignore nodes in Used by…",
    ]) {
      await expect
        .element(screen.getByRole("menuitem", { name, exact: true }))
        .toBeVisible();
    }
  });
});

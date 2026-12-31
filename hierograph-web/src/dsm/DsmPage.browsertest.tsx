import { beforeEach, describe, expect, it } from "vitest";

import { AppFrame } from "@/frame/AppFrame";
import type { Screen } from "@/frame/screens";
import { renderWithRouter } from "@/testing/render";

import { GUTTER_WIDTH, HEADER_HEIGHT } from "./drawMatrix";
import { DsmPage } from "./DsmPage";
import { CELL_SIZE_DEFAULT } from "./dsmSettings";

const SCREENS = [
  { path: "/dsm", label: "DSM", needsGraph: true },
] as unknown as Screen[];

// The screen inside the frame, as the app renders it.
function renderDsm(search = "") {
  return renderWithRouter(
    <AppFrame screens={SCREENS}>
      <DsmPage />
    </AppFrame>,
    "/dsm",
    search,
  );
}

type DsmRender = Awaited<ReturnType<typeof renderDsm>>;

function item(screen: DsmRender, name: string) {
  return screen.getByRole("treeitem", { name, exact: true });
}

function searchOf(screen: DsmRender) {
  return screen.router.state.location.search as {
    expanded_ids?: (string | number)[];
    from_id?: string | number;
    to_id?: string | number;
  };
}

// A tree row's node id, by its label.
function nodeId(label: string) {
  return (
    document.querySelector<HTMLElement>(`[data-label="${label}"]`)?.dataset
      .nodeId ?? ""
  );
}

// Expands the items along `path`, each found by its label.
async function expand(screen: DsmRender, ...path: string[]) {
  for (const name of path) {
    await item(screen, name).getByRole("button").first().click();
    await expect
      .element(item(screen, name))
      .toHaveAttribute("aria-expanded", "true");
  }
}

// Sends a mouse event to the middle of a cell: the column of the frontier
// row `from` (counted among the rows whose children aren't shown), beside the
// row of `to`. The tests run without the stylesheet, so the matrix isn't laid
// out beside the tree: the event arrives at the canvas directly.
function onCell(type: "click" | "mousemove", from: string, to: string) {
  const canvas = document.querySelector("[data-testid=dsm-overlay-canvas]")!;
  const columns = [
    ...document.querySelectorAll<HTMLElement>("[data-frontier]"),
  ].map((element) => element.dataset.label);
  const row = document
    .querySelector(`[data-frontier][data-label="${to}"]`)!
    .getBoundingClientRect();
  const bounds = canvas.getBoundingClientRect();
  // The matrix draws a row where it is in the tree, below the column
  // numbers.
  const treeTop = document
    .querySelector("[role=tree]")!
    .parentElement!.getBoundingClientRect().top;
  canvas.dispatchEvent(
    new MouseEvent(type, {
      bubbles: true,
      clientX:
        bounds.left +
        GUTTER_WIDTH +
        CELL_SIZE_DEFAULT * columns.indexOf(from) +
        CELL_SIZE_DEFAULT / 2,
      clientY: bounds.top + HEADER_HEIGHT + row.top - treeTop + row.height / 2,
    }),
  );
}

async function overlay(screen: DsmRender) {
  const canvas = screen.getByTestId("dsm-overlay-canvas");
  await expect.element(canvas).toBeVisible();
  return canvas;
}

describe("DsmPage", () => {
  // The cell width and the diagonal are kept by the browser.
  beforeEach(() => localStorage.clear());

  it("shows the tree's top level beside its matrix", async () => {
    const screen = await renderDsm();

    await expect.element(item(screen, "fixture-app")).toBeVisible();
    await expect.element(item(screen, "External Types")).toBeVisible();
    await overlay(screen);
  });

  it("selects a cell into the URL: its column depends on its row", async () => {
    const screen = await renderDsm();
    await overlay(screen);
    await expect.poll(() => nodeId("External Types")).not.toBe("");

    onCell("click", "fixture-app", "External Types");

    await expect
      .poll(() =>
        [searchOf(screen).from_id, searchOf(screen).to_id].map(String),
      )
      .toEqual([nodeId("fixture-app"), nodeId("External Types")]);
    await expect.element(screen.getByText("Weight:")).toBeVisible();
    await expect
      .element(screen.getByText("io.hierograph.examples:fixture-app:1.0.0"))
      .toBeVisible();
  });

  it("opens a container in the tree and gives its children rows and columns", async () => {
    const screen = await renderDsm();
    await overlay(screen);

    await expand(
      screen,
      "fixture-app",
      "org",
      "hg",
      "fixture",
      "basic",
      "cycle",
    );

    expect(searchOf(screen).expanded_ids).toHaveLength(6);
    await expect.element(item(screen, "alpha")).toBeVisible();
    // gamma, the first of the cycle, depends on alpha.
    onCell("mousemove", "gamma", "alpha");
    await expect
      .element(screen.getByText("org.hg.fixture.basic.cycle.gamma"))
      .toBeVisible();
    await expect
      .element(screen.getByText("org.hg.fixture.basic.cycle.alpha"))
      .toBeVisible();
  });

  it("opens as a link says: the expanded rows and the selected cell", async () => {
    const first = await renderDsm();
    await overlay(first);
    await expand(
      first,
      "fixture-app",
      "org",
      "hg",
      "fixture",
      "basic",
      "cycle",
    );
    await expect.element(item(first, "alpha")).toBeVisible();
    onCell("click", "gamma", "alpha");
    await expect.poll(() => searchOf(first).to_id).toBeDefined();
    const { searchStr } = first.router.state.location;
    await first.unmount();

    const screen = await renderDsm(searchStr);

    await expect.element(item(screen, "gamma")).toBeVisible();
    await expect
      .element(screen.getByText("org.hg.fixture.basic.cycle.gamma"))
      .toBeVisible();
  });
});

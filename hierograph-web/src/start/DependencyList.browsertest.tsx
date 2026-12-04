import "@/index.css";

import { describe, expect, it } from "vitest";

import { AppFrame } from "@/frame/AppFrame";
import type { Screen } from "@/frame/screens";
import dependencySet from "@/testing/fixtures/DependencySet.json";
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

const LIB = "org.hg.fixture.locations.lib";

describe("DependencyList", () => {
  it("keeps each end of a dependency inside its cell, however narrow", async () => {
    const screen = await renderWithRouter(
      <AppFrame screens={SCREENS}>
        <StartPage />
      </AppFrame>,
      "/",
      `?selected_ids=${idOf(LIB)}`,
    );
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
});

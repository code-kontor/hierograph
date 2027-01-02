import { describe, expect, it } from "vitest";
import { page } from "vitest/browser";

import { AppFrame } from "@/frame/AppFrame";
import type { Screen } from "@/frame/screens";
import dependencySet from "@/testing/fixtures/DependencySet.json";
import { renderWithRouter } from "@/testing/render";

import { StartPage } from "./StartPage";

const SCREENS = [
  { path: "/", label: "Dependencies", needsGraph: false },
] as unknown as Screen[];

// `lib`: 13 dependencies into it, none out of it, and 4 inside it.
const LIB = dependencySet.entries.find((entry) =>
  entry.data.hierarchicalGraph.nodes.nodes.some(
    (node) => node.text === "org.hg.fixture.locations.lib",
  ),
)!.variables.ids[0];

function renderLib(self?: string) {
  const param = self ? `&dependency_self_references=${self}` : "";
  return renderWithRouter(
    <AppFrame screens={SCREENS}>
      <StartPage />
    </AppFrame>,
    "/",
    `?selected_ids=${LIB}&dependency_direction=both${param}`,
  );
}

describe("Self-references (#110)", () => {
  it("leaves them out without the param", async () => {
    const screen = await renderLib();
    await expect
      .element(screen.getByRole("radio", { name: "Incoming, 13 dependencies" }))
      .toBeVisible();
    await expect
      .element(screen.getByText("lib depends on nothing outside itself."))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Self-references: hidden" }))
      .toBeVisible();
  });

  it("shows them in both directions, in the trees and the list", async () => {
    const screen = await renderLib("include");
    await expect
      .element(screen.getByRole("radio", { name: "Incoming, 17 dependencies" }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("radio", { name: "Outgoing, 4 dependencies" }))
      .toBeVisible();
    await expect
      .element(
        screen
          .getByRole("region", { name: "Uses" })
          .getByRole("button", { name: "Expand fixture-app" }),
      )
      .toBeVisible();
    await expect
      .element(
        screen
          .getByRole("region", { name: "Incoming dependencies" })
          .getByText(/^17 dependencies/)
          .first(),
      )
      .toBeVisible();
  });

  it("marks the selection's own nodes as in no cycle", async () => {
    const screen = await renderLib("include");
    const uses = screen.getByRole("region", { name: "Uses" });
    for (const name of ["fixture-app", "org.hg.fixture", "locations"])
      await uses.getByRole("button", { name: `Expand ${name}` }).click();
    await expect
      .element(uses.getByRole("button", { name: "Expand lib" }))
      .toBeVisible();
    expect(uses.element().textContent).not.toContain("cycle");
    expect(uses.element().querySelector('[aria-label*="cycle"]')).toBeNull();
  });

  it("is chosen in the header's menu, and hidden again by Reset view", async () => {
    const screen = await renderLib();
    await screen
      .getByRole("button", { name: "Self-references: hidden" })
      .click();
    await page
      .getByRole("menuitemradio", { name: "Show nothing else" })
      .click();
    await expect
      .element(screen.getByRole("radio", { name: "Incoming, 4 dependencies" }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("radio", { name: "Outgoing, 4 dependencies" }))
      .toBeVisible();
    await screen.getByRole("button", { name: "Reset view" }).click();
    await expect
      .element(screen.getByRole("button", { name: "Self-references: hidden" }))
      .toBeVisible();
  });

  it("counts a self-reference once in the kind filter, though it is in both sets", async () => {
    const screen = await renderLib("only");
    await screen.getByRole("button", { name: "Dependency kinds: all" }).click();
    const dialog = page.getByRole("dialog", { name: "Dependency kinds" });
    // `returns`: 3 references inside `lib`, in both sets.
    await expect
      .poll(
        () =>
          dialog.getByRole("button", { name: "Only returns" }).element()
            .parentElement?.lastElementChild?.textContent,
      )
      .toBe("3");
  });
});

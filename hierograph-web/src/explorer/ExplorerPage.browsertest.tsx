import { describe, expect, it } from "vitest";

import { AppFrame } from "@/frame/AppFrame";
import type { Screen } from "@/frame/screens";
import { renderWithRouter } from "@/testing/render";

import { ExplorerPage } from "./ExplorerPage";

const SCREENS = [
  { path: "/explorer", label: "Explorer", needsGraph: false },
] as unknown as Screen[];

// The explorer inside the frame, as the app renders it.
function renderExplorer(search = "") {
  return renderWithRouter(
    <AppFrame screens={SCREENS}>
      <ExplorerPage />
    </AppFrame>,
    "/explorer",
    search,
  );
}

describe("ExplorerPage", () => {
  it("shows the hierarchy tree, the source pane and a placeholder beside it", async () => {
    const screen = await renderExplorer();

    await expect
      .element(screen.getByRole("tree", { name: "Hierarchy" }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("heading", { name: "Source" }))
      .toBeVisible();
    await expect
      .element(
        screen.getByText("Select a type in the hierarchy to see its source."),
      )
      .toBeVisible();
    await expect
      .element(screen.getByRole("note", { name: "Lower pane" }))
      .toBeVisible();
  });

  it("asks for a single type while several nodes are selected", async () => {
    const screen = await renderExplorer("?selected_ids=1,2");

    await expect
      .element(screen.getByText("Select a single type to see its source."))
      .toBeVisible();
  });
});

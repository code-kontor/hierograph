import { describe, expect, it } from "vitest";

import { AppFrame } from "@/frame/AppFrame";
import type { Screen } from "@/frame/screens";
import sourceCode from "@/testing/fixtures/SourceCode.json";
import { renderWithRouter } from "@/testing/render";

import { ExplorerPage } from "./ExplorerPage";

const SCREENS = [
  { path: "/explorer", label: "Explorer", needsGraph: false },
] as unknown as Screen[];

// The recorded sources (see record-fixtures.ts): OrderController, which
// uses OrderService, and OrderService.
function idOf(simpleName: string): string {
  const entry = sourceCode.entries.find((candidate) =>
    candidate.data.hierarchicalGraph.node.text.endsWith(`.${simpleName}`),
  );
  if (!entry) throw new Error(`No recorded source of ${simpleName}`);
  return entry.variables.id;
}

function renderSource(id: string) {
  return renderWithRouter(
    <AppFrame screens={SCREENS}>
      <ExplorerPage />
    </AppFrame>,
    "/explorer",
    `?selected_ids=${id}`,
  );
}

describe("SourceView", () => {
  it("shows the selected type's source, coloured, nothing marked", async () => {
    const screen = await renderSource(idOf("OrderController"));
    const source = screen.getByRole("heading", { name: /^Source/ });
    await expect
      .element(source)
      .toHaveTextContent("SourceOrderController.java");
    // Coloured once the highlighter is loaded: `public` as a keyword.
    await expect
      .poll(
        () =>
          document.querySelector(
            '[data-line] span[style*="--hg-code-token-keyword"]',
          )?.textContent,
      )
      .toBeDefined();
    expect(document.querySelector("[data-marked]")).toBeNull();
  });

  it("opens a referenced type's source from its link, and Back returns", async () => {
    const controller = idOf("OrderController");
    const service = idOf("OrderService");
    const screen = await renderSource(controller);
    const link = screen
      .getByRole("link", {
        name: "OrderService",
        exact: true,
      })
      .first();
    await expect.element(link).toBeVisible();
    await expect
      .element(link)
      .toHaveAttribute(
        "title",
        "Open the source of org.hg.fixture.locations.lib.order.OrderService",
      );
    // No link in an import or a comment: OrderService is named there too.
    expect(
      document
        .querySelector('[data-line="5"]')
        ?.querySelector("[data-source-link]"),
    ).toBeNull();

    await link.click();

    await expect
      .poll(() => screen.router.state.location.search.selected_ids)
      .toEqual([service]);
    await expect
      .element(screen.getByRole("heading", { name: /^Source/ }))
      .toHaveTextContent("SourceOrderService.java");
    // The tree opened down to it.
    await expect
      .element(
        screen
          .getByRole("tree", { name: "Hierarchy" })
          .getByRole("treeitem", { name: "OrderService", exact: true }),
      )
      .toBeVisible();

    screen.router.history.back();
    await expect
      .element(screen.getByRole("heading", { name: /^Source/ }))
      .toHaveTextContent("SourceOrderController.java");
  });
});

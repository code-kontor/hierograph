import "@/index.css";

import { useState } from "react";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";

import { Pane } from "@/design-system/layout/Pane";

import type { TreeSearchResult, TreeSearchRow } from "./searchResult";
import { TreeSearch } from "./TreeSearch";

// The search of a tree on fixed rows, with the stylesheet: what fits where.

const LONG = "io.hierograph.hierarchicalgraph.model.graphstore.jvm.internal";

function found(
  id: string,
  parentId: string | null,
  text: string,
  label: string,
  matches = true,
  type = "java.package",
): TreeSearchRow {
  return { id, parentId, matches, type, text, label };
}

const RESULT: TreeSearchResult = {
  term: "graph",
  total: 1240,
  bestId: "3",
  rows: [
    found(
      "1",
      null,
      "io.hierograph:server:1.0",
      "server",
      false,
      "java.module",
    ),
    found("2", "1", LONG, LONG),
    found(
      "3",
      "2",
      `${LONG}.AVeryLongNameOfATypeThatHoldsTheGraphNearItsEnd`,
      "AVeryLongNameOfATypeThatHoldsTheGraphNearItsEnd",
      true,
      "java.class",
    ),
    // Found by its qualified name only.
    found(
      "4",
      "2",
      `${LONG}.ServiceConfigurationProperties`,
      "ServiceConfigurationProperties",
      true,
      "java.class",
    ),
  ],
};

type HarnessProps = {
  result?: TreeSearchResult;
  failed?: boolean;
  onJump: (row: TreeSearchRow) => Promise<void>;
};

function Harness({ result, failed, onJump }: HarnessProps) {
  const [text, setText] = useState("graph");
  const [open, setOpen] = useState(true);
  return (
    <div style={{ width: 280, height: 700 }}>
      <Pane
        title="Hierarchy"
        titleBar={
          open && (
            <TreeSearch
              tree="the hierarchy"
              text={text}
              onText={setText}
              request={1}
              result={result}
              failed={failed === true}
              resolve={() => Promise.reject(new Error("not asked"))}
              onJump={onJump}
              onClose={() => setOpen(false)}
            />
          )
        }
      >
        rows
      </Pane>
    </div>
  );
}

async function renderSearch(props: Partial<HarnessProps> = {}) {
  await page.viewport(1000, 800);
  onTestFinished(() => page.viewport(414, 896));
  const onJump = vi.fn(() => Promise.resolve());
  const screen = await render(
    <Harness result={RESULT} onJump={onJump} {...props} />,
  );
  return { screen, onJump };
}

const rows = () =>
  Array.from(
    document.querySelectorAll<HTMLElement>(
      '[data-search-window] [role="treeitem"]',
    ),
  );
const searchWindow = () =>
  document.querySelector<HTMLElement>("[data-search-window]")!;

describe("TreeSearch", () => {
  it("shows every hit's match in a narrow pane, no two texts over each other", async () => {
    const { screen } = await renderSearch();
    await expect.element(screen.getByRole("tree")).toBeVisible();

    const box = searchWindow().getBoundingClientRect();
    expect(box.width).toBe(360);
    expect(box.height).toBeLessThanOrEqual(480);
    for (const row of rows()) {
      const parts = Array.from(
        row.querySelectorAll<HTMLElement>("[data-label-part]"),
      ).map((part) => part.getBoundingClientRect());
      parts.slice(1).forEach((part, index) => {
        expect(part.left).toBeGreaterThanOrEqual(parts[index].right - 0.5);
      });
      expect(parts.at(-1)!.right).toBeLessThanOrEqual(box.right);
      if (row.dataset.match === undefined) continue;
      // The first mark that isn't in a part that is cut.
      const mark = row.querySelector<HTMLElement>(
        "[data-label-part].shrink-0 mark",
      );
      const visible = mark!.getBoundingClientRect();
      expect(mark!.textContent?.toLowerCase()).toBe("graph");
      expect(visible.width).toBeGreaterThan(0);
      expect(visible.right).toBeLessThanOrEqual(box.right);
    }
  });

  it("follows a label without the term by the qualified name that has it, which gives way first", async () => {
    await renderSearch();
    await expect.poll(() => rows().length).toBe(4);
    const [label, ...qualified] = Array.from(
      rows()[3].querySelectorAll<HTMLElement>("[data-label-part]"),
    );
    expect(label.textContent).toBe("ServiceConfigurationProperties");
    expect(label.querySelector("mark")).toBeNull();
    expect(qualified.map((part) => part.textContent).join("")).toBe(
      RESULT.rows[3].text,
    );
  });

  it("tells the total and that not all hits are shown", async () => {
    const { screen } = await renderSearch();
    await expect
      .element(
        screen.getByText("The first 3 of 1,240 matches. Type more to narrow."),
      )
      .toBeVisible();
    await expect
      .element(screen.getByRole("status"))
      .toHaveTextContent("1,240 matches");
  });

  it("starts from the best hit, steps from hit to hit and jumps with Enter", async () => {
    const { screen, onJump } = await renderSearch();
    const current = () =>
      rows().find((row) => row.getAttribute("aria-selected") === "true")
        ?.textContent;
    await expect.element(screen.getByRole("combobox")).toHaveFocus();
    expect(current()).toContain("AVeryLong");

    await userEvent.keyboard("{ArrowDown}");
    await expect.poll(current).toContain("ServiceConfiguration");
    // Around the end, past the module's row.
    await userEvent.keyboard("{ArrowDown}");
    await expect.poll(current).toBe(LONG);
    await userEvent.keyboard("{Enter}");

    expect(onJump).toHaveBeenCalledExactlyOnceWith(RESULT.rows[1], RESULT);
    await expect.element(screen.getByRole("combobox")).not.toBeInTheDocument();
  });

  it("opens scrolled to the current hit", async () => {
    const many = Array.from({ length: 80 }, (_, index) =>
      found(`${index}`, null, `graph${index}`, `graph${index}`),
    );
    await renderSearch({
      result: { term: "graph", total: 80, bestId: "79", rows: many },
    });
    await expect.poll(() => rows().length).toBe(80);
    await expect.poll(() => searchWindow().scrollTop).toBeGreaterThan(0);
    const last = rows()[79].getBoundingClientRect();
    expect(last.bottom).toBeLessThanOrEqual(
      searchWindow().getBoundingClientRect().bottom,
    );
  });

  it("jumps to a clicked row, an ancestor too", async () => {
    const { screen, onJump } = await renderSearch();
    await screen.getByRole("treeitem", { name: "server" }).click();
    expect(onJump).toHaveBeenCalledExactlyOnceWith(RESULT.rows[0], RESULT);
  });

  it("clears the field on Esc, and closes on the next", async () => {
    const { screen } = await renderSearch();
    await expect.element(screen.getByRole("combobox")).toHaveFocus();

    await userEvent.keyboard("{Escape}");
    await expect.element(screen.getByRole("combobox")).toHaveValue("");
    expect(searchWindow()).toBeNull();

    await userEvent.keyboard("{Escape}");
    await expect.element(screen.getByRole("combobox")).not.toBeInTheDocument();
  });

  it("says in the window that the search failed, the term kept", async () => {
    const { screen } = await renderSearch({ result: undefined, failed: true });
    await expect
      .element(screen.getByRole("alert"))
      .toHaveTextContent("The search failed.");
    await expect.element(screen.getByRole("combobox")).toHaveValue("graph");
  });
});

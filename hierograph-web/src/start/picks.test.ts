import { describe, expect, it } from "vitest";

import { nextPicks } from "./picks";

// A tree: a > b > c, and a > d.
const PATHS: Record<string, string[]> = {
  a: [],
  b: ["a"],
  c: ["b", "a"],
  d: ["a"],
};
const pathOf = (id: string) => Promise.resolve(PATHS[id] ?? []);

describe("nextPicks", () => {
  it("picks a node alone on a plain click, and drops it when it is the only pick", async () => {
    expect(await nextPicks(["b", "d"], "c", false, pathOf)).toEqual(["c"]);
    expect(await nextPicks(["c"], "c", false, pathOf)).toEqual([]);
    // One of several: it stays, alone.
    expect(await nextPicks(["c", "d"], "c", false, pathOf)).toEqual(["c"]);
  });

  it("adds a node with ⌘ or Ctrl, and takes a picked one out", async () => {
    expect(await nextPicks(["c"], "d", true, pathOf)).toEqual(["c", "d"]);
    expect(await nextPicks(["c", "d"], "c", true, pathOf)).toEqual(["d"]);
  });

  it("replaces a pick above or below the added node", async () => {
    expect(await nextPicks(["b", "d"], "c", true, pathOf)).toEqual(["d", "c"]);
    expect(await nextPicks(["c", "d"], "a", true, pathOf)).toEqual(["a"]);
  });
});

import { describe, expect, it } from "vitest";

import { graphQueryKey } from "./GraphScope";
import { currentScreen, type Screen, switchParams } from "./screens";

const SCREENS = [
  { path: "/", label: "Dependencies", needsGraph: false },
  { path: "/dsm", label: "DSM", needsGraph: true },
] as unknown as Screen[];

describe("currentScreen", () => {
  it("finds the start screen only for the root", () => {
    expect(currentScreen(SCREENS, "/")?.label).toBe("Dependencies");
    expect(currentScreen(SCREENS, "")?.label).toBe("Dependencies");
  });

  it("finds a screen for its path and the paths below it", () => {
    expect(currentScreen(SCREENS, "/dsm")?.label).toBe("DSM");
    expect(currentScreen(SCREENS, "/dsm/")?.label).toBe("DSM");
    expect(currentScreen(SCREENS, "/dsm/details")?.label).toBe("DSM");
  });

  it("finds none for an unknown path", () => {
    expect(currentScreen(SCREENS, "/dsmx")).toBeUndefined();
    expect(currentScreen(SCREENS, "/unknown")).toBeUndefined();
  });
});

describe("graphQueryKey", () => {
  const scope = (
    generation: string,
    view: string | undefined,
    viewsVersion = "v1",
  ) => ({ generation, view, viewsVersion });

  it("puts the vertical, the generation, the view and its version first", () => {
    expect(graphQueryKey("dsm", scope("7", "layers"), "matrix", 42)).toEqual([
      "dsm",
      "graph",
      "7",
      "layers",
      "v1",
      "matrix",
      42,
    ]);
  });

  it("differs between generations and hierarchy views", () => {
    const base = graphQueryKey("dsm", scope("7", undefined));
    expect(base).toEqual(["dsm", "graph", "7", null, null]);
    expect(graphQueryKey("dsm", scope("8", undefined))).not.toEqual(base);
    expect(graphQueryKey("dsm", scope("7", "layers"))).not.toEqual(base);
  });

  it("follows the views' version only in a view", () => {
    expect(graphQueryKey("dsm", scope("7", undefined, "v2"))).toEqual(
      graphQueryKey("dsm", scope("7", undefined, "v1")),
    );
    expect(graphQueryKey("dsm", scope("7", "layers", "v2"))).not.toEqual(
      graphQueryKey("dsm", scope("7", "layers", "v1")),
    );
  });
});

describe("switchParams", () => {
  const start = {
    path: "/",
    label: "Dependencies",
    needsGraph: false,
    sharedParams: ["selected_ids"],
    dependsOnShared: ["uses_pick_ids"],
  } as unknown as Screen;
  const structure = {
    path: "/structure",
    label: "Structure",
    needsGraph: true,
    sharedParams: ["selected_ids"],
    dependsOnShared: ["selected_id"],
  } as unknown as Screen;
  const other = {
    path: "/other",
    label: "Other",
    needsGraph: true,
  } as unknown as Screen;

  it("opens a screen as it was left when the shared params are the same", () => {
    const remembered = { selected_ids: ["4"], uses_pick_ids: ["9"] };
    expect(
      switchParams(structure, { selected_ids: ["4"] }, start, remembered),
    ).toEqual(remembered);
  });

  it("takes another selection along and drops what belonged to the old one", () => {
    expect(
      switchParams(
        structure,
        { selected_ids: ["5"], expanded_ids: ["1"] },
        start,
        {
          selected_ids: ["4"],
          uses_pick_ids: ["9"],
          dependency_direction: "both",
        },
      ),
    ).toEqual({ selected_ids: ["5"], dependency_direction: "both" });
  });

  it("takes a cleared selection along", () => {
    expect(
      switchParams(structure, {}, start, {
        selected_ids: ["4"],
        uses_pick_ids: ["9"],
      }),
    ).toEqual({});
  });

  it("shares nothing with a screen without the param", () => {
    expect(
      switchParams(start, { selected_ids: ["5"] }, other, { a: 1 }),
    ).toEqual({ a: 1 });
    expect(switchParams(other, {}, start, { selected_ids: ["4"] })).toEqual({
      selected_ids: ["4"],
    });
  });
});

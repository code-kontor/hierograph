import { describe, expect, it } from "vitest";

import { parseListSearch } from "./listState";

// The params that are set.
function parsed(search: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(parseListSearch(search)).filter(
      ([, value]) => value !== undefined,
    ),
  );
}

describe("parseListSearch", () => {
  it("keeps the side and the grouping, and leaves the defaults out", () => {
    expect(
      parsed({
        incoming_list_side: "target",
        incoming_list_grouping: "package",
        outgoing_list_side: "source",
      }),
    ).toEqual({
      incoming_list_side: "target",
      incoming_list_grouping: "package",
      outgoing_list_side: "source",
    });
    expect(
      parsed({
        incoming_list_side: "source",
        outgoing_list_side: "target",
        outgoing_list_grouping: "module",
      }),
    ).toEqual({});
    expect(
      parsed({ incoming_list_side: "x", incoming_list_grouping: "x" }),
    ).toEqual({});
  });

  it("opens an older link's grouping `source` on the selection's side, not grouped", () => {
    expect(
      parsed({
        incoming_list_grouping: "source",
        outgoing_list_grouping: "source",
      }),
    ).toEqual({
      incoming_list_side: "target",
      incoming_list_grouping: "none",
      outgoing_list_side: "source",
      outgoing_list_grouping: "none",
    });
  });
});

import { describe, expect, it } from "vitest";

import { Route } from "./index";

const validate = (search: Record<string, unknown>) =>
  (
    Route.options.validateSearch as (
      search: Record<string, unknown>,
    ) => Record<string, unknown>
  )(search);

describe("the start route's search", () => {
  it("takes the selected rows as an id list", () => {
    expect(validate({ selected_ids: ["1", "2"] }).selected_ids).toEqual([
      "1",
      "2",
    ]);
  });

  it("reads an older link's single selected row as a list of one", () => {
    expect(validate({ selected_id: 42 }).selected_ids).toEqual(["42"]);
    expect(validate({ selected_id: 42 })).not.toHaveProperty("selected_id");
  });

  it("keeps the Selection tree's closed tops as an id list", () => {
    expect(
      validate({ selection_collapsed_ids: ["3"] }).selection_collapsed_ids,
    ).toEqual(["3"]);
  });
});

describe("the start route's picks (#96)", () => {
  it("takes each tree's picks as an id list", () => {
    expect(
      validate({ used_by_pick_ids: ["1", "2"], uses_pick_ids: ["3"] }),
    ).toMatchObject({ used_by_pick_ids: ["1", "2"], uses_pick_ids: ["3"] });
  });

  it("reads an agent's older link with one pick per tree as a list of one", () => {
    const search = validate({
      used_by_pick_id: 1,
      selection_pick_id: 2,
      uses_pick_id: 3,
    });
    expect(search).toMatchObject({
      used_by_pick_ids: ["1"],
      selection_pick_ids: ["2"],
      uses_pick_ids: ["3"],
    });
    expect(search).not.toHaveProperty("uses_pick_id");
  });
});

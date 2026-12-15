import { describe, expect, it } from "vitest";

import { splitAtMatch } from "@/design-system/graph/MarkedText";

import {
  clearedFilterParams,
  filtersFromSearch,
  ignoredIn,
  listFilters,
  nodeMatches,
  rowKinds,
  toServerFilter,
} from "./dependencyFilters";
import {
  kindGroups,
  kindsSummary,
  matchingPreset,
  normalizeKinds,
  presetKinds,
} from "./dependencyKinds";

const ALL = [
  "annotated_by",
  "annotation_value",
  "calls",
  "casts",
  "catches",
  "class_literal",
  "extends",
  "has_type",
  "implements",
  "instantiates",
  "parameter_annotated_by",
  "parameter_type",
  "reads_field",
  "returns",
  "type_argument",
];

describe("kind metadata", () => {
  it("groups the graph's kinds in order, Other only with members", () => {
    expect(kindGroups(ALL).map((group) => group.label)).toEqual([
      "Inheritance",
      "Usage",
      "Signatures",
      "Annotations",
    ]);
    const groups = kindGroups(["calls", "zeta", "alpha", "returns"]);
    expect(groups.map((group) => [group.label, group.kinds])).toEqual([
      ["Usage", ["calls"]],
      ["Signatures", ["returns"]],
      ["Other", ["alpha", "zeta"]],
    ]);
  });

  it("presets apply to the graph's kinds", () => {
    expect(presetKinds("inheritance", ALL)).toEqual(["extends", "implements"]);
    expect(presetKinds("inheritance", ["calls"])).toEqual([]);
    expect(presetKinds("no_annotations", ALL)).not.toContain("annotated_by");
    expect(matchingPreset(["implements", "extends"], ALL)?.label).toBe(
      "Inheritance",
    );
  });

  it("names a filter by its preset or up to three kinds", () => {
    expect(kindsSummary(["extends", "implements"], ALL)).toBe("Inheritance");
    expect(kindsSummary(["instantiates", "calls"], ALL)).toBe(
      "calls, instantiates",
    );
    expect(
      kindsSummary(
        ["calls", "instantiates", "casts", "returns", "extends"],
        ALL,
      ),
    ).toBe("extends, calls, instantiates +2");
  });

  it("normalises a URL's kinds against the graph", () => {
    expect(normalizeKinds(["no_such", "calls"], ALL)).toEqual(["calls"]);
    expect(normalizeKinds(["no_such"], ALL)).toBeNull();
    expect(normalizeKinds(ALL, ALL)).toBeNull();
    expect(normalizeKinds(null, ALL)).toBeNull();
  });
});

describe("dependency filters", () => {
  const filters = filtersFromSearch({
    dependency_kinds: "calls,instantiates",
    selection_ignored_ids: ["3"],
    uses_ignored_ids: ["7"],
    uses_kept_ids: ["8"],
    // Revision 1's params are no longer read.
    uses_filter: "asm",
    uses_hidden_ids: ["9"],
  });

  it("reads the URL", () => {
    expect(filters.kinds).toEqual(["calls", "instantiates"]);
    expect(filters.trees.selection).toEqual({ ignoredIds: ["3"], keptIds: [] });
    expect(filters.trees.uses).toEqual({ ignoredIds: ["7"], keptIds: ["8"] });
    expect(filters.trees.used_by).toEqual({ ignoredIds: [], keptIds: [] });
  });

  it("maps the trees to the sides of each set, a text only in edit mode", () => {
    expect(toServerFilter(filters, "outgoing")).toEqual({
      kinds: ["calls", "instantiates"],
      ignoredSourceIds: ["3"],
      ignoredTargetIds: ["7"],
      keptTargetIds: ["8"],
    });
    expect(toServerFilter(filters, "incoming", { withKinds: false })).toEqual({
      ignoredTargetIds: ["3"],
    });
    // The tree in edit mode: its own marks don't apply, its term does.
    expect(
      toServerFilter(filters, "outgoing", {
        edit: { side: "uses", term: " asm " },
        withKinds: false,
      }),
    ).toEqual({ ignoredSourceIds: ["3"], targetText: "asm" });
    expect(toServerFilter(filtersFromSearch({}), "incoming")).toBeNull();
    // Kept ids without ignored ones constrain nothing.
    expect(
      toServerFilter(filtersFromSearch({ uses_kept_ids: ["1"] }), "outgoing"),
    ).toBeNull();
  });

  it("narrows a focused tree to its focused nodes: the root ignored, they kept", () => {
    const focused = {
      ...filtersFromSearch({
        used_by_focus_ids: ["11"],
        selection_focus_ids: ["12", "3"],
        selection_ignored_ids: ["3"],
      }),
      root: "0",
    };
    expect(toServerFilter(focused, "incoming")).toEqual({
      ignoredSourceIds: ["0"],
      keptSourceIds: ["11"],
      // An ignored focused node stays out.
      ignoredTargetIds: ["3", "0"],
      keptTargetIds: ["12"],
    });
    // Edit mode leaves the Focus on.
    expect(
      toServerFilter(focused, "incoming", {
        edit: { side: "used_by", term: "" },
      }),
    ).toMatchObject({ ignoredSourceIds: ["0"], keptSourceIds: ["11"] });
    // Until the root is known, the Focus doesn't apply.
    expect(
      toServerFilter(
        filtersFromSearch({ used_by_focus_ids: ["11"] }),
        "incoming",
      ),
    ).toBeNull();
  });

  it("counts a row's references of the filtered kinds", () => {
    const kinds = [
      { kind: "calls", count: 4 },
      { kind: "has_type", count: 1 },
      { kind: "parameter_type", count: 2 },
    ];
    expect(rowKinds(kinds, ["calls", "instantiates"])).toEqual({
      shown: [{ kind: "calls", count: 4 }],
      references: 4,
    });
    expect(rowKinds(kinds, null).references).toBe(7);
  });

  it("matches a node by its label, a package or type also by its name", () => {
    const type = { type: "java.class", text: "com.example.billing.Invoice" };
    expect(nodeMatches("BILLING", type, "Invoice")).toBe(true);
    const module = {
      type: "java.module",
      text: "com.example:billing-core:1.4.0",
    };
    expect(nodeMatches("1.4", module, "billing-core")).toBe(false);
    expect(nodeMatches("core", module, "billing-core")).toBe(true);
  });

  it("splits a label at the first match", () => {
    expect(splitAtMatch("ClassScanner$Visitor", "visitor")).toEqual({
      before: "ClassScanner$",
      match: "Visitor",
      after: "",
    });
    expect(splitAtMatch("Ledger", "x")).toBeNull();
  });
});

describe("the filters of a list", () => {
  const filters = filtersFromSearch({
    dependency_kinds: "calls",
    used_by_ignored_ids: "1",
    selection_ignored_ids: "2",
    selection_kept_ids: "3",
    uses_ignored_ids: "4",
  });

  it("counts the kinds, then the ignored nodes of the list's two trees", () => {
    expect(listFilters(filters, "incoming")).toEqual([
      { kind: "kinds" },
      { kind: "ignored", side: "used_by" },
      { kind: "ignored", side: "selection" },
    ]);
    expect(listFilters(filters, "outgoing")).toEqual([
      { kind: "kinds" },
      { kind: "ignored", side: "selection" },
      { kind: "ignored", side: "uses" },
    ]);
  });

  it("counts no tree with kept nodes only", () => {
    const keptOnly = filtersFromSearch({ used_by_kept_ids: "1" });
    expect(listFilters(keptOnly, "incoming")).toEqual([]);
  });

  it("clears the kinds and the marks of the trees it names, ignored and kept", () => {
    expect(
      clearedFilterParams([
        { kind: "kinds" },
        { kind: "ignored", side: "selection" },
      ]),
    ).toEqual({
      dependency_kinds: undefined,
      selection_ignored_ids: undefined,
      selection_kept_ids: undefined,
    });
  });
});

describe("ignoredIn", () => {
  const filters = filtersFromSearch({
    uses_ignored_ids: ["ext", "lib"],
    uses_kept_ids: ["keep"],
  });

  it("names the tree for an end ignored there, or below an ignored row", () => {
    expect(ignoredIn(filters, "outgoing", ["ext"])).toBe("Uses");
    expect(ignoredIn(filters, "outgoing", ["java.util", "ext"])).toBe("Uses");
  });

  it("is null for an end the tree keeps, or another tree's, or unmarked", () => {
    expect(ignoredIn(filters, "outgoing", ["keep", "lib"])).toBeNull();
    expect(ignoredIn(filters, "incoming", ["ext"])).toBeNull();
    expect(ignoredIn(filters, "outgoing", ["app"])).toBeNull();
  });
});

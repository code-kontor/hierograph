import { describe, expect, it } from "vitest";

import { linkTarget } from "./uiEvents";

const ORIGIN = "http://localhost:3080";
const BASE = "/ui/";

describe("linkTarget", () => {
  it("resolves a link after the UI's base against this tab's origin", () => {
    expect(linkTarget("?selected_ids=42", ORIGIN, BASE)).toBe(
      "http://localhost:3080/ui/?selected_ids=42",
    );
    expect(linkTarget("structure?dependency_ids=1-2", ORIGIN, BASE)).toBe(
      "http://localhost:3080/ui/structure?dependency_ids=1-2",
    );
  });

  it("refuses a link that would leave the UI", () => {
    expect(linkTarget("//example.com/ui/", ORIGIN, BASE)).toBeNull();
    expect(linkTarget("https://example.com/ui/", ORIGIN, BASE)).toBeNull();
    expect(linkTarget("../graphql", ORIGIN, BASE)).toBeNull();
    expect(linkTarget("/actuator/env", ORIGIN, BASE)).toBeNull();
  });
});

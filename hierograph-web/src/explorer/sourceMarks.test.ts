import { describe, expect, it } from "vitest";

import { placeReferences, referenceLabel } from "./sourceMarks";
import type { SourceReference } from "./sourceQueries";

const TEXT = `package a.b;

import a.c.Base;
import a.c.Line;

// Uses Line.
public class Service extends Base {
  private Line last;

  public Line lineFor(Order order) {
    return new Line(order);
  }
}`.split("\n");

function reference(
  targetType: string,
  line: number | null,
  exact: boolean,
  kind = "calls",
): SourceReference {
  return {
    line,
    exact,
    kind,
    fromType: "a.b.Service",
    fromMember: "a.c.Line lineFor(a.b.Order)",
    targetId: null,
    targetKind: null,
    targetType,
    targetMember: null,
  };
}

describe("placeReferences", () => {
  it("marks a reference with its own line there", () => {
    const marks = placeReferences(TEXT, [reference("a.c.Line", 11, true)]);
    expect(marks.lines).toEqual([
      { line: 11, exact: true, references: [reference("a.c.Line", 11, true)] },
    ]);
  });

  it("finds a signature type above the method's first line", () => {
    const marks = placeReferences(TEXT, [
      reference("a.b.Order", 11, false, "parameter_type"),
    ]);
    expect(marks.lines.map((mark) => [mark.line, mark.exact])).toEqual([
      [10, false],
    ]);
  });

  it("looks above the method's first line before on it", () => {
    const marks = placeReferences(TEXT, [
      reference("a.c.Line", 11, false, "returns"),
    ]);
    expect(marks.lines.map((mark) => mark.line)).toEqual([10]);
  });

  it("finds a declaration in the code, not in imports or comments", () => {
    const marks = placeReferences(TEXT, [
      reference("a.c.Line", null, false, "has_type"),
      reference("a.c.Base", null, false, "extends"),
    ]);
    expect(marks.lines.map((mark) => mark.line)).toEqual([7, 8, 10, 11]);
    expect(marks.unplaced).toEqual([]);
  });

  it("keeps what the text doesn't name apart", () => {
    const object = reference("java.lang.Object", null, false, "extends");
    expect(placeReferences(TEXT, [object]).unplaced).toEqual([object]);
  });

  it("matches a nested type by its own name, as a whole word", () => {
    const marks = placeReferences(
      ["Liner x;", "Outer.Line y;"],
      [reference("a.Outer$Line", null, false, "has_type")],
    );
    expect(marks.lines.map((mark) => mark.line)).toEqual([2]);
  });
});

describe("referenceLabel", () => {
  it("names types simply and a constructor as new", () => {
    expect(
      referenceLabel({
        ...reference("a.c.Line", 11, true),
        targetMember: "void <init>(a.b.Order)",
      }),
    ).toBe("calls Line.new(Order) in lineFor(Order)");
  });
});

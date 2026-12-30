import { describe, expect, it } from "vitest";

import { linePieces, linksOf } from "./sourceLinks";
import type { SourceReference } from "./sourceQueries";

function reference(
  targetType: string,
  targetId: string | null = targetType,
  targetKind: string | null = "java.class",
): SourceReference {
  return {
    line: 1,
    exact: true,
    kind: "calls",
    fromType: "a.b.Service",
    fromMember: null,
    targetId,
    targetKind,
    targetType,
    targetMember: null,
  };
}

// The linked text of each link, as it reads.
function linkedText(text: string, references: SourceReference[]): string[] {
  return linksOf(text, references).map((link) =>
    text.slice(link.start, link.end),
  );
}

describe("linksOf", () => {
  it("links a type's simple name as a whole word", () => {
    const text = "  GraphStore store = GraphStoreTest.make(new GraphStore());";
    const links = linksOf(text, [reference("a.c.GraphStore")]);
    expect(links.map((link) => link.start)).toEqual([2, 45]);
    expect(linkedText(text, [reference("a.c.GraphStore")])).toEqual([
      "GraphStore",
      "GraphStore",
    ]);
  });

  it("names a nested type by its last part", () => {
    expect(
      linkedText("  Location at = locate();", [
        reference("a.c.SourceFiles$Location"),
      ]),
    ).toEqual(["Location"]);
  });

  it("leaves out comments, strings and character literals", () => {
    const text = "Line a = make(\"Line\", 'L'); /* Line */ Line b; // Line";
    expect(
      linksOf(text, [reference("a.c.Line")]).map((link) => link.start),
    ).toEqual([0, 39]);
    expect(
      linkedText('val s = """Line"""; Line()', [reference("a.c.Line")]),
    ).toEqual(["Line"]);
  });

  it("links no import and no package line", () => {
    expect(linksOf("import a.c.Line;", [reference("a.c.Line")])).toEqual([]);
    expect(linksOf("package a.c.Line;", [reference("a.c.Line")])).toEqual([]);
  });

  it("links no library type, and no type without a node", () => {
    const text = "String name = Line.of(Order.X);";
    expect(
      linkedText(text, [
        reference("java.lang.String", "s", "external.type"),
        reference("a.c.Order", null, null),
        reference("a.c.Line"),
      ]),
    ).toEqual(["Line"]);
  });

  it("makes one link of two references to one type", () => {
    const text = "new Line(Line.EMPTY)";
    const links = linksOf(text, [reference("a.c.Line"), reference("a.c.Line")]);
    expect(links).toHaveLength(2);
    expect(new Set(links.map((link) => link.targetId))).toEqual(
      new Set(["a.c.Line"]),
    );
  });

  it("keeps the first of two types with one simple name", () => {
    const links = linksOf("Line a;", [
      reference("a.c.Line", "first"),
      reference("a.d.Line", "second"),
    ]);
    expect(links).toHaveLength(1);
  });
});

describe("linePieces", () => {
  it("splits a token at a link, keeping its colour", () => {
    const text = "new GraphStore();";
    const links = linksOf(text, [reference("a.c.GraphStore")]);
    const pieces = linePieces(
      text,
      [
        { content: "new", color: "k" },
        { content: " ", color: "f" },
        { content: "GraphStore()", color: "t" },
        { content: ";", color: "f" },
      ],
      links,
    );
    expect(
      pieces.map((piece) => ({
        link: piece.link !== null,
        text: piece.tokens.map((token) => token.content).join(""),
        colors: piece.tokens.map((token) => token.color),
      })),
    ).toEqual([
      { link: false, text: "new ", colors: ["k", "f"] },
      { link: true, text: "GraphStore", colors: ["t"] },
      { link: false, text: "();", colors: ["t", "f"] },
    ]);
  });

  it("joins the tokens of one link into one run", () => {
    const text = "a.Line";
    const links = linksOf(text, [reference("x.Line")]);
    const pieces = linePieces(
      text,
      [
        { content: "a.Li", color: "1" },
        { content: "ne", color: "2" },
      ],
      links,
    );
    expect(pieces).toHaveLength(2);
    expect(pieces[1].tokens.map((token) => token.content)).toEqual([
      "Li",
      "ne",
    ]);
  });

  it("is one plain run without tokens or links", () => {
    expect(linePieces("int x;", undefined, [])).toEqual([
      { link: null, tokens: [{ content: "int x;", color: undefined }] },
    ]);
  });
});

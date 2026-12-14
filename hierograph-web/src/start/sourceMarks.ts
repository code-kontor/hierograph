import type { SourceReference } from "./sourceQueries";

// Where the references of a source file are marked (#87). A reference with
// its own line is marked there. The class file gives a method's signature
// types only the method's first line: they are looked for in the lines above
// it, back to the declaration. A declaration has no line at all: it is looked
// for in the whole text, by the target's simple name. Found in the text, a
// mark is approximate.

export type LineMark = {
  line: number;
  // Whether at least one reference is on the line for certain.
  exact: boolean;
  references: SourceReference[];
};

export type SourceMarks = {
  // By line, in line order.
  lines: LineMark[];
  // The references not found in the text (an implicit `extends Object`).
  unplaced: SourceReference[];
};

// How far above a method's first line its signature is looked for.
const SIGNATURE_REACH = 30;

export function placeReferences(
  lines: readonly string[],
  references: readonly SourceReference[],
): SourceMarks {
  const marks = new Map<number, LineMark>();
  const unplaced: SourceReference[] = [];
  const mark = (line: number, exact: boolean, reference: SourceReference) => {
    const existing = marks.get(line);
    if (existing) {
      existing.exact ||= exact;
      existing.references.push(reference);
    } else marks.set(line, { line, exact, references: [reference] });
  };
  const matcher = (reference: SourceReference) =>
    wordPattern(simpleName(reference.targetType));
  for (const reference of references) {
    if (reference.line !== null && reference.exact) {
      mark(reference.line, true, reference);
    } else if (reference.line !== null) {
      const pattern = matcher(reference);
      const found = searchUp(lines, reference.line - 1, pattern);
      mark(found ?? reference.line, false, reference);
    } else {
      const pattern = matcher(reference);
      const found = lines.flatMap((text, index) =>
        isCode(text) && pattern.test(text) ? [index + 1] : [],
      );
      if (found.length === 0) unplaced.push(reference);
      for (const line of found) mark(line, false, reference);
    }
  }
  return {
    lines: [...marks.values()].sort((a, b) => a.line - b.line),
    unplaced,
  };
}

// The line at or above `line` (1-based) that names the pattern, if any.
function searchUp(
  lines: readonly string[],
  line: number,
  pattern: RegExp,
): number | undefined {
  const last = Math.max(1, line - SIGNATURE_REACH);
  for (let current = Math.min(line, lines.length); current >= last; current--) {
    const text = lines[current - 1] ?? "";
    if (isCode(text) && pattern.test(text)) return current;
  }
  return undefined;
}

// A line that can cause a dependency: not an import, not the package, not a
// comment.
function isCode(text: string): boolean {
  const trimmed = text.trimStart();
  return !(
    trimmed.startsWith("import ") ||
    trimmed.startsWith("package ") ||
    trimmed.startsWith("//") ||
    trimmed.startsWith("*") ||
    trimmed.startsWith("/*")
  );
}

// `a.b.Outer$Inner` → `Inner`.
export function simpleName(fqn: string): string {
  return fqn.slice(Math.max(fqn.lastIndexOf("."), fqn.lastIndexOf("$")) + 1);
}

function wordPattern(word: string): RegExp {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\w$])${escaped}(?![\\w$])`);
}

// A member as the code names it: types by their simple names, a constructor
// as `new` (`void <init>(a.b.Order)` → `new(Order)`).
export function memberLabel(member: string): string {
  const simple = member.replace(/[\w$]+(?:\.[\w$]+)+/g, (name) =>
    simpleName(name),
  );
  return simple
    .replace(/^void <init>/, "new")
    .replace(/^void <clinit>/, "static");
}

// One reference as a line of text: `calls OrderLine.new() from lineFor(Order)`.
export function referenceLabel(reference: SourceReference): string {
  const target = simpleName(reference.targetType);
  const member = reference.targetMember
    ? `.${memberLabel(reference.targetMember).replace(/^\S+ /, "")}`
    : "";
  const from = reference.fromMember
    ? ` in ${memberLabel(reference.fromMember).replace(/^\S+ /, "")}`
    : "";
  return `${reference.kind.replaceAll("_", " ")} ${target}${member}${from}`;
}

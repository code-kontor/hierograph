import type { CodeToken } from "./highlighter";
import { simpleName } from "./sourceMarks";
import type { SourceReference } from "./sourceQueries";

// The links of a marked line (docs/source-viewer.md): every occurrence, in
// code, of the simple name of a type the line's references point to, as a
// whole word. Only a type of the workspace is a link: a library type has no
// source here.

// A link: the characters `[start, end)` of the line, and the type it opens.
export type SourceLink = {
  start: number;
  end: number;
  targetId: string;
  targetType: string;
};

// A run of a line: its tokens, and the link they are, if any.
export type LinePiece = {
  link: SourceLink | null;
  tokens: CodeToken[];
};

// A type of the workspace: its node is a Java type, not a library stub.
function isWorkspaceType(reference: SourceReference): boolean {
  return (
    reference.targetId !== null &&
    reference.targetKind?.startsWith("java.") === true
  );
}

export function linksOf(
  text: string,
  references: readonly SourceReference[],
): SourceLink[] {
  const trimmed = text.trimStart();
  if (trimmed.startsWith("import ") || trimmed.startsWith("package ")) {
    return [];
  }
  // One link per target: two references to one type share it.
  const targets = new Map<string, string>();
  for (const reference of references) {
    if (isWorkspaceType(reference) && reference.targetId !== null) {
      targets.set(reference.targetId, reference.targetType);
    }
  }
  const code = codeMask(text);
  const found: SourceLink[] = [];
  for (const [targetId, targetType] of targets) {
    const name = simpleName(targetType);
    for (const match of text.matchAll(wordPattern(name))) {
      const start = match.index;
      if (code[start]) {
        found.push({ start, end: start + name.length, targetId, targetType });
      }
    }
  }
  // Two types of one simple name: the first one found keeps the place.
  found.sort((a, b) => a.start - b.start);
  const links: SourceLink[] = [];
  for (const link of found) {
    const last = links.at(-1);
    if (!last || link.start >= last.end) links.push(link);
  }
  return links;
}

function wordPattern(word: string): RegExp {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\w$])${escaped}(?![\\w$])`, "g");
}

// For each character of the line, whether it is code: not in a comment, a
// string or a character literal. A line on its own: a block comment opened
// on an earlier line isn't seen (such a line holds no marked reference).
function codeMask(text: string): boolean[] {
  const mask = Array.from({ length: text.length }, () => false);
  let at = 0;
  while (at < text.length) {
    if (text.startsWith("//", at)) break;
    if (text.startsWith("/*", at)) {
      const close = text.indexOf("*/", at + 2);
      at = close === -1 ? text.length : close + 2;
      continue;
    }
    const quote = text.startsWith('"""', at) ? '"""' : text[at];
    if (quote === '"""' || quote === '"' || quote === "'") {
      at = closingQuote(text, at + quote.length, quote);
      continue;
    }
    mask[at] = true;
    at += 1;
  }
  return mask;
}

// Where a literal opened before `from` ends: after its closing quote, or at
// the line's end.
function closingQuote(text: string, from: number, quote: string): number {
  let at = from;
  while (at < text.length) {
    if (quote !== '"""' && text[at] === "\\") {
      at += 2;
      continue;
    }
    if (text.startsWith(quote, at)) return at + quote.length;
    at += 1;
  }
  return text.length;
}

// A line as runs of tokens, cut where a link starts or ends; consecutive
// tokens of one link are one run. Without tokens (a file shown plain, or
// before the highlighter is loaded), the line is one uncoloured token.
export function linePieces(
  text: string,
  tokens: readonly CodeToken[] | undefined,
  links: readonly SourceLink[],
): LinePiece[] {
  const source = tokens ?? [{ content: text, color: undefined }];
  const pieces: LinePiece[] = [];
  const push = (link: SourceLink | null, token: CodeToken) => {
    if (token.content === "") return;
    const last = pieces.at(-1);
    if (last && last.link === link) last.tokens.push(token);
    else pieces.push({ link, tokens: [token] });
  };
  let offset = 0;
  for (const token of source) {
    const end = offset + token.content.length;
    let at = offset;
    for (const link of links) {
      if (link.end <= at || link.start >= end) continue;
      if (link.start > at) {
        push(null, slice(token, offset, at, link.start));
      }
      const until = Math.min(link.end, end);
      push(link, slice(token, offset, Math.max(at, link.start), until));
      at = until;
    }
    if (at < end) push(null, slice(token, offset, at, end));
    offset = end;
  }
  return pieces;
}

// The part `[from, to)` of the line that lies in a token starting at
// `offset`, in the token's colour.
function slice(
  token: CodeToken,
  offset: number,
  from: number,
  to: number,
): CodeToken {
  return {
    content: token.content.slice(from - offset, to - offset),
    color: token.color,
  };
}

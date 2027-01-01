import { twMerge } from "tailwind-merge";

import { aroundMatch, type MarkedPart, markedParts } from "./searchResult";

type MarkedLabelProps = {
  label: string;
  // The qualified name: where the term is when the label doesn't hold it.
  text: string;
  term: string;
  className?: string;
};

// A row's label with every occurrence of a search's term marked. It is a run
// of flex items for the row it is in: what doesn't fit gives way away from
// the first match, which stays visible. A term that is only in the qualified
// name is shown there, after the label, subdued; that part gives way first.
export function MarkedLabel({
  label,
  text,
  term,
  className,
}: MarkedLabelProps) {
  const needle = term.trim().toLowerCase();
  const inLabel = needle === "" || label.toLowerCase().includes(needle);
  if (inLabel) {
    return <Shortened text={label} term={term} className={className} />;
  }
  return (
    <>
      <span
        data-label-part
        className={twMerge(
          "truncate",
          // A short one isn't cut at all.
          label.length > 6 ? "min-w-[6ch]" : "shrink-0",
          className,
        )}
      >
        {label}
      </span>
      {text.toLowerCase().includes(needle) && (
        <>
          <span aria-hidden className="w-1 shrink-0" />
          <Shortened
            text={text}
            term={term}
            className="text-fg-muted font-mono text-[12px]"
          />
        </>
      )}
    </>
  );
}

type ShortenedProps = {
  text: string;
  term: string;
  className?: string;
};

// The longer side gives way first, down to its ellipsis, then the other.
const YIELDS_FIRST = "shrink-[10000]";
const YIELDS_NEXT = "shrink-[100]";

function Shortened({ text, term, className }: ShortenedProps) {
  const { before, match, after } = aroundMatch(text, term);
  const beforeFirst = before.length > after.length;
  // The parts are marked as the whole text is: an occurrence may run over
  // the cut between two of them.
  const parts = markedParts(text, term);
  const part = "min-w-[1ch] truncate whitespace-pre";
  return (
    <>
      {before !== "" && (
        // Cut at its start: right-to-left overflow, left-to-right text.
        <span
          data-label-part
          dir="rtl"
          className={twMerge(
            part,
            beforeFirst ? YIELDS_FIRST : YIELDS_NEXT,
            className,
          )}
        >
          <bdi dir="ltr">
            <Marked parts={slice(parts, 0, before.length)} />
          </bdi>
        </span>
      )}
      {match !== "" && (
        <span
          data-label-part
          className={twMerge("shrink-0 whitespace-pre", className)}
        >
          <Marked
            parts={slice(parts, before.length, before.length + match.length)}
          />
        </span>
      )}
      {after !== "" && (
        <span
          data-label-part
          className={twMerge(
            part,
            beforeFirst ? YIELDS_NEXT : YIELDS_FIRST,
            className,
          )}
        >
          <Marked
            parts={slice(parts, before.length + match.length, text.length)}
          />
        </span>
      )}
    </>
  );
}

// The parts' characters from `from` up to `to`.
function slice(parts: MarkedPart[], from: number, to: number): MarkedPart[] {
  const cut: MarkedPart[] = [];
  let at = 0;
  for (const part of parts) {
    const text = part.text.slice(Math.max(from - at, 0), Math.max(to - at, 0));
    if (text !== "") cut.push({ text, marked: part.marked });
    at += part.text.length;
  }
  return cut;
}

type MarkedProps = { parts: MarkedPart[] };

function Marked({ parts }: MarkedProps) {
  const spans = parts.map((part, index) =>
    part.marked ? (
      // The primary text colour, also in a subdued text: it is legible on
      // the mark's fill.
      <mark key={index} className="bg-match-bg text-fg">
        {part.text}
      </mark>
    ) : (
      <span key={index}>{part.text}</span>
    ),
  );
  return <>{spans}</>;
}

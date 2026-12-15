// A label split at the first case-insensitive occurrence of the term, for
// marking it; `null` when it doesn't occur.
export function splitAtMatch(
  label: string,
  term: string,
): { before: string; match: string; after: string } | null {
  const needle = term.trim().toLowerCase();
  if (needle === "") return null;
  const at = label.toLowerCase().indexOf(needle);
  if (at < 0) return null;
  return {
    before: label.slice(0, at),
    match: label.slice(at, at + needle.length),
    after: label.slice(at + needle.length),
  };
}

type MarkedTextProps = {
  // The whole label and the term marked in it.
  label: string;
  term: string;
  // The part of the label this element shows: [from, to).
  from: number;
  to: number;
};

// A part of a label with the first match of the term marked (the match may
// fall partly or wholly outside the part).
export function MarkedText({ label, term, from, to }: MarkedTextProps) {
  const text = label.slice(from, to);
  const split = term === "" ? null : splitAtMatch(label, term);
  if (!split) return <>{text}</>;
  const start = Math.max(split.before.length, from);
  const end = Math.min(split.before.length + split.match.length, to);
  if (start >= end) return <>{text}</>;
  return (
    <>
      {label.slice(from, start)}
      <mark className="bg-match-bg text-inherit">
        {label.slice(start, end)}
      </mark>
      {label.slice(end, to)}
    </>
  );
}

type QualifiedNameProps = {
  name: string;
  // The search's term to mark ("" for none).
  term: string;
};

// A qualified name as the dependency list shows one: the qualifier subdued,
// giving way when narrow; the last segment stays whole.
export function QualifiedName({ name, term }: QualifiedNameProps) {
  const dot = name.lastIndexOf(".");
  if (dot < 0) {
    return (
      <span className="truncate">
        <MarkedText label={name} term={term} from={0} to={name.length} />
      </span>
    );
  }
  return (
    <>
      <span className="text-fg-muted truncate">
        <MarkedText label={name} term={term} from={0} to={dot + 1} />
      </span>
      <span className="shrink-0">
        <MarkedText label={name} term={term} from={dot + 1} to={name.length} />
      </span>
    </>
  );
}

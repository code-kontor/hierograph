type QualifiedNameProps = {
  name: string;
};

// A qualified name as the dependency list shows one: the qualifier subdued,
// giving way when narrow; the last segment stays whole. One with a search's
// term marked is a `MarkedLabel`.
export function QualifiedName({ name }: QualifiedNameProps) {
  const dot = name.lastIndexOf(".");
  if (dot < 0) return <span className="truncate">{name}</span>;
  return (
    <>
      <span className="text-fg-muted truncate">{name.slice(0, dot + 1)}</span>
      <span className="shrink-0">{name.slice(dot + 1)}</span>
    </>
  );
}

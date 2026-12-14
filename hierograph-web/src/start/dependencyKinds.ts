// The kinds of dependency, as the kind filter shows them: in groups, in this
// order, with presets. The only place in the client that names kind ids; the
// kinds a graph has come from the server (`dependencyKinds`).

export type KindGroupId =
  "inheritance" | "usage" | "signatures" | "annotations" | "other";

type KnownGroup = {
  id: Exclude<KindGroupId, "other">;
  label: string;
  kinds: string[];
};

const KNOWN_GROUPS: KnownGroup[] = [
  { id: "inheritance", label: "Inheritance", kinds: ["extends", "implements"] },
  {
    id: "usage",
    label: "Usage",
    kinds: [
      "calls",
      "instantiates",
      "reads_field",
      "casts",
      "catches",
      "class_literal",
    ],
  },
  {
    id: "signatures",
    label: "Signatures",
    kinds: ["has_type", "parameter_type", "returns", "type_argument"],
  },
  {
    id: "annotations",
    label: "Annotations",
    kinds: ["annotated_by", "parameter_annotated_by", "annotation_value"],
  },
];

export type KindGroup = { id: KindGroupId; label: string; kinds: string[] };

// The groups in the filter's order, and their names.
export const KIND_GROUP_IDS: readonly KindGroupId[] = [
  ...KNOWN_GROUPS.map((group) => group.id),
  "other",
];

export const KIND_GROUP_LABELS: Record<KindGroupId, string> = {
  ...(Object.fromEntries(
    KNOWN_GROUPS.map((group) => [group.id, group.label]),
  ) as Record<Exclude<KindGroupId, "other">, string>),
  other: "Other",
};

// The group a kind is in; a kind in none of the known groups is Other.
export function kindGroupOf(kind: string): KindGroupId {
  return (
    KNOWN_GROUPS.find((group) => group.kinds.includes(kind))?.id ?? "other"
  );
}

// The kinds of a graph in groups, in the filter's order: each known group with
// the kinds the graph has, then `Other`, the rest alphabetically. A group
// without members is left out.
export function kindGroups(graphKinds: readonly string[]): KindGroup[] {
  const have = new Set(graphKinds);
  const known = new Set(KNOWN_GROUPS.flatMap((group) => group.kinds));
  const groups: KindGroup[] = KNOWN_GROUPS.map((group) => ({
    ...group,
    kinds: group.kinds.filter((kind) => have.has(kind)),
  }));
  groups.push({
    id: "other",
    label: "Other",
    kinds: graphKinds.filter((kind) => !known.has(kind)).sort(),
  });
  return groups.filter((group) => group.kinds.length > 0);
}

// The graph's kinds in the filter's order.
export function orderedKinds(graphKinds: readonly string[]): string[] {
  return kindGroups(graphKinds).flatMap((group) => group.kinds);
}

// A kind as the page writes it: `has_type` → `has type`.
export function kindLabel(kind: string): string {
  return kind.replaceAll("_", " ");
}

export type KindPreset = { id: string; label: string };

export const KIND_PRESETS: KindPreset[] = [
  { id: "all", label: "All" },
  { id: "inheritance", label: "Inheritance" },
  { id: "usage", label: "Usage" },
  { id: "signatures", label: "Signatures" },
  { id: "no_annotations", label: "No annotations" },
];

// The kinds a preset sets, of those the graph has, in the filter's order.
export function presetKinds(
  preset: string,
  graphKinds: readonly string[],
): string[] {
  const all = orderedKinds(graphKinds);
  const group = (id: string) =>
    new Set(KNOWN_GROUPS.find((known) => known.id === id)?.kinds ?? []);
  switch (preset) {
    case "all":
      return all;
    case "no_annotations": {
      const annotations = group("annotations");
      return all.filter((kind) => !annotations.has(kind));
    }
    default: {
      const members = group(preset);
      return all.filter((kind) => members.has(kind));
    }
  }
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  const set = new Set(a);
  return a.length === b.length && b.every((item) => set.has(item));
}

// The preset whose kinds equal `kinds`, if one does (`all` never: a filter of
// every kind is no filter).
export function matchingPreset(
  kinds: readonly string[],
  graphKinds: readonly string[],
): KindPreset | undefined {
  return KIND_PRESETS.find(
    (preset) =>
      preset.id !== "all" &&
      presetKinds(preset.id, graphKinds).length > 0 &&
      sameSet(presetKinds(preset.id, graphKinds), kinds),
  );
}

// The text of the kind chip: the preset's name, or up to three kinds and
// `+n` for the rest (`calls, instantiates, casts +2`).
export function kindsSummary(
  kinds: readonly string[],
  graphKinds: readonly string[],
): string {
  const preset = matchingPreset(kinds, graphKinds);
  if (preset) return preset.label;
  const chosen = new Set(kinds);
  const ordered = [
    ...orderedKinds(graphKinds).filter((kind) => chosen.has(kind)),
    ...kinds.filter((kind) => !graphKinds.includes(kind)),
  ];
  const shown = ordered.slice(0, 3).map(kindLabel).join(", ");
  return ordered.length > 3 ? `${shown} +${ordered.length - 3}` : shown;
}

// The kind filter of a URL against the graph's kinds: unknown ids dropped, in
// the filter's order; `null` (no filter) when none is left or every kind is.
export function normalizeKinds(
  kinds: readonly string[] | null,
  graphKinds: readonly string[],
): string[] | null {
  if (kinds === null) return null;
  const chosen = new Set(kinds);
  const known = orderedKinds(graphKinds).filter((kind) => chosen.has(kind));
  if (known.length === 0 || known.length === graphKinds.length) return null;
  return known;
}

# Hierograph GraphStore Facts — Specification

The module `io.hierograph.graphstore.jvm.facts` defines the **facts** the bytecode
scanner produces and a snapshot stores: the class, member, parameter and dependency facts,
and the vocabularies of node kinds, dependency kinds and modifiers. It depends on the Kotlin
standard library only.

The scanner produces these facts, the
[archive](../../io.hierograph.graphstore.jvm.archive/spec/hierograph-graphstore-archive.md)
writes and reads them as the Parquet tables of a snapshot, and the store and the server
load them. Modules that only use the vocabularies, such as `io.hierograph.server.mapping`
and `io.hierograph.server.views`, depend on this module alone.

---

## The fact model


Package `io.hierograph.graphstore.jvm.facts`. Every class is an immutable value.

| Type | Holds | Table |
|------|-------|-------|
| `ClassFacts` | one class file: `fqn`, `kind` (a type kind of `JavaNodeKind`), `modifiers` (`TypeModifiers` bits), `members`, `classHash` (empty when unknown), `sourceFile` | `types`, `members`, `parameters` |
| `MemberFacts` | one field, method or constructor: `key`, `kind`, `signature`, `name`, `modifiers` (`MemberModifiers` bits), `lineFrom`, `lineTo`, `parameters`, `bridgeTarget` | `members` |
| `ParameterFacts` | one declared parameter: `index`, `name`, `typeFqn`, `annotations` | `parameters` |
| `Dependency` | one detail fact: `fromKey`, `fromType`, `toKey`, `toType`, `kind`, `line`, and `fromArtifact`, the artifact of the class file it comes from ([archive §3, §5.3](../../io.hierograph.graphstore.jvm.archive/spec/hierograph-graphstore-archive.md#3-writing-a-snapshot)); it is not a column, because the archive a row sits in names its artifact | `dependencies` |
| `ArtifactClasspath`, `ClasspathEntry` | an artifact's key, display name and classpath entries, without the artifact itself | `classpath` |

A class's dependencies are not part of its `ClassFacts`. They travel beside it as a list of
`Dependency`, because they are large and are read on demand.

The vocabularies are enums and helpers:

- **`JavaNodeKind`** — the node kinds, with their tool names (`java.class`, …) as `value`.
  `TYPES` are the five type kinds, `MEMBERS` are `FIELD` and `METHOD`, `NODE_KINDS` the kinds
  a graph node can have. `EXTERNAL_TYPE` (`"external.type"`) is the kind of an unscanned
  type; it is a string, not an enum value, and `isTypeKind` accepts both. The tables store
  the enum **names** (`CLASS`, `CONSTRUCTOR`).
- **`DependencyKind`** — the relationships of [format §5.2](../../io.hierograph.graphstore.jvm.archive/spec/hierograph-graphstore-format.md), with their wire names as `value`.
  `counted` says whether a kind adds weight to the aggregate (all but `RAISES` and the
  derived kinds); `derived` marks `OVERRIDES`, `READ_BY` and `WRITTEN_BY`, which are computed
  at load and never stored. `AGGREGATED` lists the counted kinds in vocabulary order,
  `STRUCTURAL` the kinds behind the `extends` / `implements` / `annotatedBy` flags, and
  `toMap` turns per-kind counts into the tools' `{wire name: count}` form.
- **`TypeModifiers`, `MemberModifiers`** — pack and decode the bits of [format §5.1](../../io.hierograph.graphstore.jvm.archive/spec/hierograph-graphstore-format.md).
  `modifiers`, `methodModifiers` and `fieldModifiers` decode into the canonical lists the
  tools show; `isGeneric` and `isConstant` read the two bits that are not modifiers.

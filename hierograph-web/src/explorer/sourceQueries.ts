import { queryOptions } from "@tanstack/react-query";

import { graphQueryKey, type GraphScope } from "@/frame/GraphScope";
import { execute } from "@/graphql/client";
import { graphql } from "@/graphql/generated";

import { type CodeToken, tokenize } from "./highlighter";

// A type's source code, read-only, and the references of the types compiled
// from its file, line by line (#87).
export const SourceCodeQuery = graphql(`
  query SourceCode($view: String, $id: ID!) {
    hierarchicalGraph(view: $view) {
      node(id: $id) {
        id
        text
        sourceCode {
          path
          language
          text
          references {
            line
            exact
            kind
            fromType
            fromMember
            target {
              id
              type
            }
            targetType
            targetMember
          }
        }
      }
    }
  }
`);

// One reference of the file: from a member of one of its types (or the type
// itself) to a type or one of its members. `line` is `null` for a
// declaration (a supertype, a field's type, an annotation); `exact` is false
// for a line the class file records only roughly (a method's signature types,
// on the method's first line).
export type SourceReference = {
  line: number | null;
  exact: boolean;
  kind: string;
  fromType: string;
  fromMember: string | null;
  targetId: string | null;
  // The target node's kind (`java.class`, `external.type`, …); `null`
  // without a node.
  targetKind: string | null;
  targetType: string;
  targetMember: string | null;
};

export type SourceCode = {
  // The type whose source it is.
  id: string;
  fqn: string;
  path: string;
  language: string;
  lines: string[];
  // `null` while the server rebuilds its detail data.
  references: SourceReference[] | null;
};

// `null` when the node isn't a type of the workspace or its file isn't found.
export function sourceCodeQueryOptions(scope: GraphScope, id: string) {
  return queryOptions({
    queryKey: graphQueryKey("explorer", scope, "sourceCode", id),
    async queryFn(): Promise<SourceCode | null> {
      const data = await execute(SourceCodeQuery, {
        view: scope.view ?? null,
        id,
      });
      const node = data.hierarchicalGraph?.node;
      const source = node?.sourceCode;
      if (!node || !source) return null;
      return {
        id: node.id,
        fqn: node.text,
        path: source.path,
        language: source.language,
        lines: source.text.split(/\r?\n/),
        references:
          source.references?.map(({ target, ...reference }) => ({
            ...reference,
            targetId: target?.id ?? null,
            targetKind: target?.type ?? null,
          })) ?? null,
      };
    },
    staleTime: Infinity,
  });
}

// A file's lines as coloured tokens (docs/source-viewer.md), once per file;
// `null` for a file shown plain.
export function sourceTokensQueryOptions(
  scope: GraphScope,
  source: SourceCode,
) {
  return queryOptions({
    queryKey: graphQueryKey("explorer", scope, "sourceTokens", source.id),
    queryFn(): Promise<CodeToken[][] | null> {
      return tokenize(source.lines, source.language);
    },
    staleTime: Infinity,
  });
}

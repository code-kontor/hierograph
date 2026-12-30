import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { type MouseEvent } from "react";

import { Pane } from "@/design-system/layout/Pane";
import { type GraphScope, useGraphScope } from "@/frame/GraphScope";
import { historyStep } from "@/frame/history";
import { dependencyPickPathQueryOptions } from "@/hierarchy/queries";
import { useSelectedIds } from "@/hierarchy/selection";

import type { CodeToken } from "./highlighter";
import {
  type LinePiece,
  linePieces,
  linksOf,
  type SourceLink,
} from "./sourceLinks";
import { placeReferences, simpleName } from "./sourceMarks";
import {
  type SourceCode,
  sourceCodeQueryOptions,
  sourceTokensQueryOptions,
} from "./sourceQueries";

// The source code of the type selected in the hierarchy tree, read-only and
// coloured (#87, docs/source-viewer.md); the types it references are links
// to their sources. Nothing in it is marked yet.
export function SourcePane() {
  const scope = useGraphScope();
  const selectedIds = useSelectedIds();
  if (!scope || selectedIds === undefined) {
    return (
      <SourceMessage text="Select a type in the hierarchy to see its source." />
    );
  }
  if (selectedIds.length > 1) {
    return <SourceMessage text="Select a single type to see its source." />;
  }
  return (
    <SourceView
      // Another type starts at its first mark.
      key={selectedIds[0]}
      scope={scope}
      id={selectedIds[0]}
    />
  );
}

type SourceMessageProps = {
  text: string;
};

function SourceMessage({ text }: SourceMessageProps) {
  return (
    <Pane
      title={
        <span role="heading" aria-level={2}>
          Source
        </span>
      }
      bodyClassName="flex items-center justify-center"
    >
      <p className="text-fg-muted text-[13px]">{text}</p>
    </Pane>
  );
}

type SourceViewProps = {
  scope: GraphScope;
  id: string;
};

function SourceView({ scope, id }: SourceViewProps) {
  const query = useQuery(sourceCodeQueryOptions(scope, id));
  if (query.isPending) return <SourceMessage text="Loading the source…" />;
  if (!query.data) {
    return (
      <SourceMessage text="No source for this node: it isn't a type of the workspace, or its file isn't in the source roots its module declares." />
    );
  }
  return <LoadedSource scope={scope} source={query.data} />;
}

type LoadedSourceProps = {
  scope: GraphScope;
  source: SourceCode;
};

function LoadedSource({ scope, source }: LoadedSourceProps) {
  // Coloured once the highlighter is there; plain until then.
  const tokens = useQuery(sourceTokensQueryOptions(scope, source)).data;
  const openType = useOpenType(scope);
  // Where the references are: the types they name on their lines are links.
  // The lines themselves aren't marked.
  const placed = placeReferences(source.lines, source.references ?? []);
  const byLine = new Map(placed.lines.map((mark) => [mark.line, mark]));
  const rows = source.lines.map((text, index) => {
    const mark = byLine.get(index + 1);
    return (
      <SourceLine
        key={index}
        number={index + 1}
        pieces={linePieces(
          text,
          tokens?.[index],
          mark ? linksOf(text, mark.references) : [],
        )}
        onOpen={openType}
      />
    );
  });
  return (
    <Pane
      title={
        <span
          role="heading"
          aria-level={2}
          className="flex min-w-0 gap-1"
          title={source.path}
        >
          Source
          <span className="text-fg truncate normal-case">
            {source.path.slice(source.path.lastIndexOf("/") + 1)}
          </span>
        </span>
      }
      subHeader={
        <span className="text-fg-muted block truncate font-mono text-[12px]">
          {source.path}
        </span>
      }
      bodyClassName="p-0"
    >
      <div className="min-w-max py-1 font-mono text-[12px]">{rows}</div>
    </Pane>
  );
}

type SourceLineProps = {
  number: number;
  pieces: LinePiece[];
  onOpen: (link: SourceLink) => Promise<void>;
};

// A line: its number, and its text in its tokens' colours, the referenced
// types of the workspace as links.
function SourceLine({ number, pieces, onOpen }: SourceLineProps) {
  const runs = pieces.map((piece, index) => (
    <LineRun key={index} piece={piece} onOpen={onOpen} />
  ));
  return (
    <div data-line={number} className="flex leading-[18px] whitespace-pre">
      <span className="text-fg-subtle w-12 shrink-0 pr-3 text-right select-none">
        {number}
      </span>
      <span className="pr-3 text-(--hg-code-foreground)">
        {pieces.length === 0 ? " " : runs}
      </span>
    </div>
  );
}

type LineRunProps = {
  piece: LinePiece;
  onOpen: (link: SourceLink) => Promise<void>;
};

// A run of a line's tokens; a link's run opens its type's source.
function LineRun({ piece, onOpen }: LineRunProps) {
  const tokens = piece.tokens.map((token, index) => (
    <CodeSpan key={index} token={token} />
  ));
  const link = piece.link;
  if (!link) return <>{tokens}</>;
  // A plain click selects the type here; with ⌘, Ctrl, Shift or the middle
  // button the browser opens the link, in a new tab.
  const click = async (event: MouseEvent) => {
    if (
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    event.preventDefault();
    await onOpen(link);
  };
  return (
    <Link
      to="."
      search={
        ((previous: Record<string, unknown>) => ({
          view: previous.view,
          selected_ids: [link.targetId],
        })) as never
      }
      onClick={click}
      title={`Open the source of ${link.targetType}`}
      data-source-link={link.targetId}
      className="cursor-pointer decoration-1 underline-offset-2 hover:underline"
    >
      {tokens}
    </Link>
  );
}

type CodeSpanProps = {
  token: CodeToken;
};

function CodeSpan({ token }: CodeSpanProps) {
  return <span style={{ color: token.color }}>{token.content}</span>;
}

// Opens the source of a link's type: selects it in the hierarchy tree, the
// tree opened down to it, as a history step (Back goes to the file before).
function useOpenType(scope: GraphScope) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  return async (link: SourceLink) => {
    const path = await queryClient.fetchQuery(
      dependencyPickPathQueryOptions(scope, link.targetId),
    );
    await navigate({
      to: ".",
      resetScroll: false,
      search: (previous: Record<string, unknown>) => {
        const before = Array.isArray(previous.expanded_ids)
          ? (previous.expanded_ids as unknown[]).map(String)
          : [];
        return {
          ...previous,
          selected_ids: [link.targetId],
          selected_cycle_ids: undefined,
          expanded_ids: [...new Set([...before, ...path])],
        };
      },
      ...historyStep(`Open source of ${simpleName(link.targetType)}`),
    } as never);
  };
}

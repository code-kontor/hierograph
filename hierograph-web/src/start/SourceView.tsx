import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { twMerge } from "tailwind-merge";

import { Pane } from "@/design-system/layout/Pane";
import { ghostIconTriggerClassName } from "@/design-system/ui/dropdown-menu";
import { type GraphScope, useGraphScope } from "@/frame/GraphScope";

import {
  type LineMark,
  placeReferences,
  referenceLabel,
  simpleName,
} from "./sourceMarks";
import {
  type SourceCode,
  sourceCodeQueryOptions,
  type SourceReference,
} from "./sourceQueries";

// The source view's params (see the start route): the type whose source is
// open (`source_id`), the dependency's target it was opened for
// (`source_target_id`), and which references are marked
// (`source_references`: `all`; without it, those to the target, or all when
// there is no target).
export const SOURCE_PARAMS = [
  "source_id",
  "source_target_id",
  "source_references",
] as const;

export const SOURCE_REFERENCES = ["all"] as const;

type SourceSearch = {
  source_id?: string;
  source_target_id?: string;
  source_references?: (typeof SOURCE_REFERENCES)[number];
};

// Opens the source of `sourceId`, its references to `targetId` marked.
export function useOpenSource() {
  const navigate = useNavigate();
  return async (sourceId: string, targetId: string | undefined) => {
    await navigate({
      to: ".",
      resetScroll: false,
      search: (previous: Record<string, unknown>) => ({
        ...previous,
        source_id: sourceId,
        source_target_id: targetId,
        source_references: undefined,
      }),
    } as never);
  };
}

// Whether a source is open: the screen shows it over the dependency trees.
export function useSourceOpen(): boolean {
  const search: SourceSearch = useSearch({ strict: false });
  return search.source_id !== undefined;
}

// A type's source code, read-only, over the dependency trees (#87): the lines
// that cause a dependency are marked, those of the dependency it was opened
// for, or all of the file's.
export function SourceOverlay() {
  const scope = useGraphScope();
  const search: SourceSearch = useSearch({ strict: false });
  if (!scope || search.source_id === undefined) return null;
  return (
    <SourceView
      // A new source starts at its first mark.
      key={`${search.source_id}:${search.source_target_id ?? ""}`}
      scope={scope}
      id={search.source_id}
      targetId={search.source_target_id}
      all={search.source_references === "all"}
    />
  );
}

type SourceViewProps = {
  scope: GraphScope;
  id: string;
  targetId: string | undefined;
  all: boolean;
};

function SourceView({ scope, id, targetId, all }: SourceViewProps) {
  const query = useQuery(sourceCodeQueryOptions(scope, id));
  const navigate = useNavigate();
  const close = async () => {
    await navigate({
      to: ".",
      resetScroll: false,
      search: (previous: Record<string, unknown>) => ({
        ...previous,
        ...Object.fromEntries(SOURCE_PARAMS.map((param) => [param, undefined])),
      }),
    } as never);
  };
  const showAll = async (value: boolean) => {
    await navigate({
      to: ".",
      resetScroll: false,
      replace: true,
      search: (previous: Record<string, unknown>) => ({
        ...previous,
        source_references: value ? "all" : undefined,
      }),
    } as never);
  };
  const source = query.data;
  const closeButton = (
    <button
      type="button"
      aria-label="Close the source"
      title="Close the source"
      onClick={close}
      className={twMerge(ghostIconTriggerClassName, "size-6 shrink-0")}
    >
      <X className="size-3.5" />
    </button>
  );
  if (!source) {
    return (
      <Pane
        title={
          <span role="heading" aria-level={2}>
            Source
          </span>
        }
        toolbar={closeButton}
      >
        <p className="text-fg-muted text-[13px]">
          {query.isPending
            ? "Loading the source…"
            : "No source for this type: it isn't a type of the workspace, or its file isn't in the source roots its module declares."}
        </p>
      </Pane>
    );
  }
  return (
    <LoadedSource
      source={source}
      targetId={targetId}
      all={all || targetId === undefined}
      canNarrow={targetId !== undefined}
      onShowAll={showAll}
      closeButton={closeButton}
    />
  );
}

type LoadedSourceProps = {
  source: SourceCode;
  targetId: string | undefined;
  all: boolean;
  canNarrow: boolean;
  onShowAll: (all: boolean) => Promise<void>;
  closeButton: ReactNode;
};

function LoadedSource({
  source,
  targetId,
  all,
  canNarrow,
  onShowAll,
  closeButton,
}: LoadedSourceProps) {
  const references = (source.references ?? []).filter(
    (reference) =>
      all ||
      (reference.targetId === targetId && reference.fromType === source.fqn),
  );
  const marks = placeReferences(source.lines, references);
  const byLine = new Map(marks.lines.map((mark) => [mark.line, mark]));
  const [current, setCurrent] = useState(0);
  const at = Math.min(current, Math.max(0, marks.lines.length - 1));
  const currentLine = marks.lines[at]?.line;
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (currentLine === undefined) return;
    body.current
      ?.querySelector(`[data-line="${currentLine}"]`)
      ?.scrollIntoView?.({ block: "center" });
  }, [currentLine]);
  const step = (by: number) => {
    const count = marks.lines.length;
    if (count > 0) setCurrent((at + by + count) % count);
  };
  const rows = source.lines.map((text, index) => (
    <SourceLine
      key={index}
      number={index + 1}
      text={text}
      mark={byLine.get(index + 1)}
      current={index + 1 === currentLine}
    />
  ));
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
      toolbar={
        <>
          {canNarrow && <ShowSwitch all={all} onShowAll={onShowAll} />}
          <span className="text-fg-muted mr-1 font-sans text-[12px] normal-case tabular-nums">
            {marks.lines.length === 0
              ? "no marked lines"
              : `${at + 1} of ${marks.lines.length}`}
          </span>
          <button
            type="button"
            aria-label="Previous marked line"
            title="Previous marked line"
            disabled={marks.lines.length === 0}
            onClick={() => step(-1)}
            className={twMerge(ghostIconTriggerClassName, "size-6")}
          >
            <ChevronUp className="size-3.5" />
          </button>
          <button
            type="button"
            aria-label="Next marked line"
            title="Next marked line"
            disabled={marks.lines.length === 0}
            onClick={() => step(1)}
            className={twMerge(ghostIconTriggerClassName, "size-6")}
          >
            <ChevronDown className="size-3.5" />
          </button>
          {closeButton}
        </>
      }
      subHeader={
        <SourceNotes
          path={source.path}
          rebuilding={source.references === null}
          unplaced={marks.unplaced}
        />
      }
      bodyClassName="p-0"
    >
      <div ref={body} className="min-w-max py-1 font-mono text-[12px]">
        {rows}
      </div>
    </Pane>
  );
}

type ShowSwitchProps = {
  all: boolean;
  onShowAll: (all: boolean) => Promise<void>;
};

// Which references are marked: the dependency's, or all of the file's.
function ShowSwitch({ all, onShowAll }: ShowSwitchProps) {
  return (
    <div
      role="radiogroup"
      aria-label="Marked references"
      className="border-border-strong mr-2 flex items-center gap-px rounded-[5px] border p-px normal-case"
    >
      <ShowSegment
        checked={!all}
        label="Dependency"
        title="Mark the references of the dependency the source was opened for"
        onChoose={() => onShowAll(false)}
      />
      <ShowSegment
        checked={all}
        label="All"
        title="Mark every reference of the file"
        onChoose={() => onShowAll(true)}
      />
    </div>
  );
}

type ShowSegmentProps = {
  checked: boolean;
  label: string;
  title: string;
  onChoose: () => Promise<void>;
};

function ShowSegment({ checked, label, title, onChoose }: ShowSegmentProps) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      title={title}
      onClick={onChoose}
      className={twMerge(
        "text-fg-subtle hover:bg-state-hover hover:text-fg-muted focus-visible:ring-ring flex h-5 items-center rounded-[3px] px-1.5 text-[12px] whitespace-nowrap outline-none focus-visible:ring-2",
        checked &&
          "bg-state-selected-secondary-bg hover:bg-state-selected-secondary-bg text-fg hover:text-fg shadow-[inset_0_0_0_1px_var(--hg-border-strong)]",
      )}
    >
      {label}
    </button>
  );
}

type SourceNotesProps = {
  path: string;
  rebuilding: boolean;
  unplaced: SourceReference[];
};

// The file's path, and what isn't marked: the references while the server
// rebuilds its detail data, and those the text doesn't name.
function SourceNotes({ path, rebuilding, unplaced }: SourceNotesProps) {
  const names = [
    ...new Set(unplaced.map((reference) => referenceLabel(reference))),
  ].join(", ");
  return (
    <div className="text-fg-muted flex flex-col gap-0.5 text-[12px]">
      <span className="truncate font-mono">{path}</span>
      {rebuilding && (
        <span className="text-status-warning">
          The server is rebuilding its detail data: no lines are marked yet.
        </span>
      )}
      {names !== "" && <span>Not found in the text: {names}</span>}
    </div>
  );
}

type SourceLineProps = {
  number: number;
  text: string;
  mark: LineMark | undefined;
  current: boolean;
};

// A line: its number, a bar where it is marked (solid where a reference is
// on it for certain, dashed where it was found by name), and its text; the
// references it holds as its tooltip.
function SourceLine({ number, text, mark, current }: SourceLineProps) {
  const title = mark
    ? [
        ...new Set(
          mark.references.map(
            (reference) =>
              `${referenceLabel(reference)}${mark.exact ? "" : " (found by name)"}`,
          ),
        ),
      ].join("\n")
    : undefined;
  return (
    <div
      data-line={number}
      data-marked={mark ? (mark.exact ? "exact" : "approximate") : undefined}
      aria-current={current ? "true" : undefined}
      title={title}
      className={twMerge(
        "flex leading-[18px] whitespace-pre",
        mark && "bg-state-selected-secondary-bg",
        current && "bg-state-selected-bg",
      )}
    >
      <span className="text-fg-subtle w-12 shrink-0 pr-2 text-right select-none">
        {number}
      </span>
      <span
        aria-hidden
        className={twMerge(
          "mr-2 w-[3px] shrink-0",
          mark &&
            (mark.exact
              ? "bg-state-selected-bar"
              : "border-state-selected-bar border-l-[3px] border-dotted"),
        )}
      />
      <span className="pr-3">{text === "" ? " " : text}</span>
    </div>
  );
}

// The name of the source type, for the row's menu.
export function sourceMenuLabel(text: string): string {
  return `Open source of ${simpleName(text)}`;
}

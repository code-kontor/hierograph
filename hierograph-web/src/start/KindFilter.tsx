import { useQuery } from "@tanstack/react-query";
import { Funnel } from "lucide-react";
import { useId, useState } from "react";
import { twMerge } from "tailwind-merge";

import { ghostIconTriggerClassName } from "@/design-system/ui/dropdown-menu";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/design-system/ui/popover";
import { useGraphScope } from "@/frame/GraphScope";
import { useSelectedIds } from "@/hierarchy/selection";

import { toServerFilter } from "./dependencyFilters";
import {
  KIND_PRESETS,
  type KindGroup,
  kindGroups,
  kindLabel,
  presetKinds,
} from "./dependencyKinds";
import { useDirectionMode } from "./DependencyTrees";
import { useDependencyTreePicks } from "./picks";
import { dependencyKindCountsQueryOptions, type KindCountSet } from "./queries";
import { useSelfReferences } from "./selfReferences";
import { EditControls } from "./TreeFilter";
import { useDependencyFilters } from "./useDependencyFilters";

// The kind filter's button in the dependency pane's header, and its popover
// (dependency filters specification, §6.2, §6.3): an icon at rest, `n of m`
// while a filter is set.
export function KindFilterButton() {
  const [open, setOpen] = useState(false);
  const state = useDependencyFilters(open);
  const { filters, graphKinds } = state;
  const active = filters.kinds !== null;
  const n = filters.kinds?.length ?? 0;
  const m = graphKinds?.length;
  const name = active
    ? `Dependency kinds: ${n} of ${m ?? "…"} selected`
    : "Dependency kinds: all";
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={name}
          aria-haspopup="dialog"
          aria-expanded={open}
          title={name}
          className={twMerge(
            ghostIconTriggerClassName,
            "shrink-0 normal-case",
            active &&
              "bg-state-selected-bg text-state-selected-fg hover:bg-state-selected-bg w-auto gap-1 px-1.5 text-[12px] font-semibold tabular-nums",
          )}
        >
          <Funnel aria-hidden className="size-3.5" />
          {active && `${n} of ${m ?? "…"}`}
        </button>
      </PopoverTrigger>
      <PopoverContent
        role="dialog"
        aria-label="Dependency kinds"
        align="end"
        className="w-[19rem] p-0 normal-case"
        // Esc closes the popover, not the selection.
        onEscapeKeyDown={(event) => event.stopPropagation()}
      >
        {graphKinds === undefined ? (
          <p className="text-fg-muted p-3 text-[12px]">Loading the kinds…</p>
        ) : (
          <KindFilterPanel
            graphKinds={graphKinds}
            onDone={() => setOpen(false)}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}

type KindFilterPanelProps = {
  graphKinds: string[];
  // Closes the popover; the focus returns to the kind button.
  onDone: () => void;
};

function KindFilterPanel({ graphKinds, onDone }: KindFilterPanelProps) {
  const { filters, setKinds } = useDependencyFilters(true);
  const counts = useKindCounts();
  const chosen = filters.kinds ?? graphKinds;
  const groups = kindGroups(graphKinds);
  const equals = (kinds: string[]) =>
    kinds.length === chosen.length &&
    kinds.every((kind) => chosen.includes(kind));
  const presets = KIND_PRESETS.map((preset) => {
    const kinds = presetKinds(preset.id, graphKinds);
    return (
      <PresetButton
        key={preset.id}
        label={preset.label}
        pressed={kinds.length > 0 && equals(kinds)}
        disabled={kinds.length === 0}
        onClick={() => setKinds(preset.id === "all" ? null : kinds)}
      />
    );
  });
  const toggle = async (kind: string, on: boolean) => {
    const next = on
      ? [...chosen, kind]
      : chosen.filter((other) => other !== kind);
    await setKinds(next.length === graphKinds.length ? null : next);
  };
  const sections = groups.map((group) => (
    <KindGroupSection
      key={group.id}
      group={group}
      chosen={chosen}
      counts={counts}
      onToggle={toggle}
      onOnly={(kind) => setKinds([kind])}
    />
  ));
  return (
    <div className="flex max-h-[min(36rem,calc(100vh-120px))] flex-col text-[13px]">
      <div className="flex items-center gap-1 px-3 pt-3 pb-2">
        <h2 className="text-fg min-w-0 flex-1 text-[13px] font-semibold">
          Dependency kinds
        </h2>
        <EditControls
          marked={filters.kinds !== null}
          onReset={() => setKinds(null)}
          onDone={onDone}
        />
      </div>
      <div className="border-border flex flex-wrap gap-1.5 border-b px-3 pb-2.5">
        {presets}
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-2 py-1.5">{sections}</div>
      <p className="border-border text-fg-muted border-t px-3 py-2 text-[12px]">
        Applies to the trees, the hierarchy arcs and the list. Numbers are
        references with the other filters applied.
      </p>
    </div>
  );
}

// The references per kind of the sets on display, without the kind filter.
function useKindCounts(): Map<string, number> | undefined {
  const scope = useGraphScope();
  const selectedIds = useSelectedIds();
  const picks = useDependencyTreePicks();
  const mode = useDirectionMode();
  const { filters } = useDependencyFilters(true);
  const incoming: KindCountSet =
    mode === "outgoing"
      ? null
      : {
          picks: { source: picks.usedBy, target: picks.part },
          filter: toServerFilter(filters, "incoming", { withKinds: false }),
        };
  const outgoing: KindCountSet =
    mode === "incoming"
      ? null
      : {
          picks: { source: picks.part, target: picks.uses },
          filter: toServerFilter(filters, "outgoing", { withKinds: false }),
        };
  const query = useQuery({
    ...dependencyKindCountsQueryOptions(
      scope ?? { generation: "", view: undefined, viewsVersion: null },
      selectedIds ?? [],
      useSelfReferences(),
      incoming,
      outgoing,
    ),
    enabled: scope !== undefined && selectedIds !== undefined,
  });
  return query.data;
}

type PresetButtonProps = {
  label: string;
  pressed: boolean;
  disabled: boolean;
  onClick: () => Promise<void>;
};

function PresetButton({
  label,
  pressed,
  disabled,
  onClick,
}: PresetButtonProps) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className={twMerge(
        "border-border-strong text-fg-muted hover:bg-state-hover focus-visible:ring-ring h-6 rounded-full border px-2.5 text-[12px] outline-none focus-visible:ring-2 disabled:opacity-40",
        pressed &&
          "bg-state-selected-bg text-state-selected-fg hover:bg-state-selected-bg",
      )}
    >
      {label}
    </button>
  );
}

type KindGroupSectionProps = {
  group: KindGroup;
  chosen: string[];
  counts: Map<string, number> | undefined;
  onToggle: (kind: string, on: boolean) => Promise<void>;
  onOnly: (kind: string) => Promise<void>;
};

function KindGroupSection({
  group,
  chosen,
  counts,
  onToggle,
  onOnly,
}: KindGroupSectionProps) {
  const headingId = useId();
  const rows = group.kinds.map((kind) => (
    <KindRow
      key={kind}
      kind={kind}
      checked={chosen.includes(kind)}
      last={chosen.length === 1 && chosen[0] === kind}
      count={counts === undefined ? undefined : (counts.get(kind) ?? 0)}
      onToggle={onToggle}
      onOnly={onOnly}
    />
  ));
  return (
    <div role="group" aria-labelledby={headingId} className="pb-1">
      <h3 id={headingId} className="text-fg-muted px-1 pt-1 pb-0.5 text-[12px]">
        {group.label}
      </h3>
      {rows}
    </div>
  );
}

type KindRowProps = {
  kind: string;
  checked: boolean;
  // The only kind left: it can't be unticked.
  last: boolean;
  count: number | undefined;
  onToggle: (kind: string, on: boolean) => Promise<void>;
  onOnly: (kind: string) => Promise<void>;
};

function KindRow({
  kind,
  checked,
  last,
  count,
  onToggle,
  onOnly,
}: KindRowProps) {
  const label = kindLabel(kind);
  return (
    <div className="group/kind hover:bg-state-hover focus-within:bg-state-hover flex min-h-6 items-center gap-1 rounded-[4px] px-1">
      <label
        className="flex min-w-0 flex-1 items-center gap-2 py-0.5"
        title={last ? "At least one kind stays selected" : undefined}
      >
        <input
          type="checkbox"
          checked={checked}
          disabled={last}
          onChange={(event) => onToggle(kind, event.target.checked)}
          className="size-3.5 shrink-0 accent-[var(--hg-accent)]"
        />
        <span className="truncate">{label}</span>
      </label>
      <button
        type="button"
        aria-label={`Only ${label}`}
        onClick={() => onOnly(kind)}
        className="focus-visible:ring-ring min-h-6 rounded-[3px] px-1 text-[12px] text-[var(--hg-accent)] opacity-0 outline-none group-focus-within/kind:opacity-100 group-hover/kind:opacity-100 hover:underline focus-visible:opacity-100 focus-visible:ring-2"
      >
        only
      </button>
      <span
        className={twMerge(
          "w-10 shrink-0 text-right text-[12px] tabular-nums",
          count === 0 ? "text-[var(--hg-fg-subtle)]" : "text-fg-muted",
        )}
      >
        {count ?? ""}
      </span>
    </div>
  );
}

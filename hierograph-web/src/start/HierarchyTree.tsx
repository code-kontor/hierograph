import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { PinOff } from "lucide-react";
import { useRef, useState } from "react";
import { twMerge } from "tailwind-merge";

import { Pane } from "@/design-system/layout/Pane";
import { ghostIconTriggerClassName } from "@/design-system/ui/dropdown-menu";
import { Message } from "@/design-system/ui/message";
import { type GraphScope, useGraphScope } from "@/frame/GraphScope";
import { HierarchyTreeView } from "@/hierarchy/HierarchyTreeView";
import { hierarchyTreeRootQueryOptions } from "@/hierarchy/queries";

import {
  ARC_AREA_WIDTH,
  type ArcFocus,
  ArcFocusMenu,
  TreeArcs,
} from "./TreeArcs";

// The hierarchy of the current hierarchy view (or the scanned hierarchy
// without one) as a tree, loaded level by level as nodes are expanded. Each
// level's siblings are in dependency order (those depending on the others on
// top), its dependency cycles marked. The tree ends at the types: their
// members' dependencies aren't resolved yet, so they would have no arcs.
// Beside the tree, arcs show the dependencies between the visible rows. The
// open rows and the pinned arcs are in the URL, so the screen comes back as
// it was left.
export function HierarchyTree() {
  const scope = useGraphScope();
  const view = scope?.view ?? "";
  const search: TreeSearch = useSearch({ strict: false });
  const setSearch = useSetTreeSearch();
  const pinned = pinnedFocus(search);
  // Pinning is navigation (push).
  const onPin = async (focus: ArcFocus | null) => {
    await setSearch(
      {
        pinned_id: focus?.kind === "row" ? focus.id : undefined,
        pinned_cycle_ids: focus?.kind === "cycle" ? focus.members : undefined,
      },
      false,
    );
  };
  return (
    // The view is named on its card and in the header already.
    <Pane
      title="Hierarchy"
      toolbar={pinned !== null && <UnpinButton onUnpin={() => onPin(null)} />}
      bodyClassName="p-1.5"
    >
      {scope ? (
        // A new view starts collapsed.
        <TreeRoot key={view} scope={scope} pinned={pinned} onPin={onPin} />
      ) : (
        <p className="text-fg-muted p-1.5 text-[13px]">
          No graph is loaded, so there is no hierarchy to show yet.
        </p>
      )}
    </Pane>
  );
}

// The tree's params (see the start route). A lone numeric id may come in as
// a number; ids are compared as strings.
type TreeSearch = {
  expanded_ids?: (string | number)[];
  pinned_id?: string | number;
  pinned_cycle_ids?: (string | number)[];
};

function useSetTreeSearch() {
  const navigate = useNavigate();
  return async (change: Partial<TreeSearch>, replace: boolean) => {
    await navigate({
      to: ".",
      search: (previous: Record<string, unknown>) => ({
        ...previous,
        ...change,
      }),
      replace,
    } as never);
  };
}

function pinnedFocus(search: TreeSearch): ArcFocus | null {
  if (search.pinned_id !== undefined) {
    return { kind: "row", id: String(search.pinned_id) };
  }
  if (search.pinned_cycle_ids !== undefined) {
    return { kind: "cycle", members: search.pinned_cycle_ids.map(String) };
  }
  return null;
}

type UnpinButtonProps = {
  onUnpin: () => void;
};

function UnpinButton({ onUnpin }: UnpinButtonProps) {
  return (
    <button
      type="button"
      aria-label="Unpin the arcs"
      title="Unpin the arcs (Esc)"
      onClick={onUnpin}
      className={twMerge(ghostIconTriggerClassName, "size-5")}
    >
      <PinOff className="size-3.5" />
    </button>
  );
}

type TreeRootProps = {
  scope: GraphScope;
  pinned: ArcFocus | null;
  onPin: (focus: ArcFocus | null) => Promise<void>;
};

function TreeRoot({ scope, pinned, onPin }: TreeRootProps) {
  const query = useQuery(hierarchyTreeRootQueryOptions(scope));
  const search: TreeSearch = useSearch({ strict: false });
  const setSearch = useSetTreeSearch();
  const expandedIds = (search.expanded_ids ?? []).map(String);
  const expanded = new Set(expandedIds);
  const [hovered, setHovered] = useState<ArcFocus | null>(null);
  const clearHover = useRef<ReturnType<typeof setTimeout>>(undefined);
  // Expanding is a view toggle (replace).
  const toggle = async (id: string) => {
    const next = expanded.has(id)
      ? expandedIds.filter((other) => other !== id)
      : [...expandedIds, id];
    await setSearch({ expanded_ids: next.length > 0 ? next : undefined }, true);
  };
  // Leaving a row clears the hover a moment later, so the pointer can move
  // into the arc area (which keeps the arcs) without them vanishing.
  const hover = (focus: ArcFocus | null) => {
    if (clearHover.current) clearTimeout(clearHover.current);
    clearHover.current = undefined;
    if (focus !== null) setHovered(focus);
    else clearHover.current = setTimeout(() => setHovered(null), 150);
  };

  if (query.isPending) {
    return <Message variant="loading" title="Loading the hierarchy…" />;
  }
  if (query.isError) {
    return (
      <Message variant="error" title="The hierarchy can't be loaded">
        {query.error.message}
      </Message>
    );
  }
  return (
    <TreeArcs scope={scope} hovered={hovered} pinned={pinned} onPin={onPin}>
      <HierarchyTreeView
        scope={scope}
        level={query.data}
        expanded={expanded}
        onToggle={toggle}
        onHover={hover}
        // A row's and a cycle bar's context menu pins their arcs.
        wrap={(focus, element) => (
          <ArcFocusMenu focus={focus}>{element}</ArcFocusMenu>
        )}
        trailingWidth={ARC_AREA_WIDTH}
      />
    </TreeArcs>
  );
}

import { useNavigate, useSearch } from "@tanstack/react-router";
import { PanelLeftOpen } from "lucide-react";
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import type { PanelImperativeHandle, PanelSize } from "react-resizable-panels";

import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/design-system/ui/resizable";
import { useMediaQuery } from "@/design-system/useMediaQuery";
import { VIEW_STATE } from "@/frame/history";

import { HierarchyTree, type TreeMenu } from "./HierarchyTree";
import {
  HIERARCHY_SEARCH,
  isSearchShortcut,
  type SearchState,
  type TreeSearches,
  TreeSearchesContext,
  useOpenSearch,
  useSearchState,
} from "./treeSearches";

type HierarchyLayoutProps = {
  // The screen beside the tree, on a wide screen.
  children: ReactNode;
  // The screen below the tree, on a narrow one: panes of fixed heights.
  narrow: ReactNode;
  // Where the browser keeps the split, per screen.
  autoSaveId: string;
  // The screen's params that belong to the tree's selection.
  selectionParams?: readonly string[];
  // The screen's params that a cleared selection clears too.
  clearedParams?: readonly string[];
  // The selection's name on the collapsed tree's rail.
  railSelection?: ReactNode;
  // The screen's items in the tree's menus.
  treeMenu?: TreeMenu;
  // Whether the tree opens down to a link's selection (see `HierarchyTree`).
  opensToLink?: boolean;
};

// A screen with the hierarchy tree: on a wide screen the tree on the left and
// the screen on the right, as tall as the window; on a narrow one the tree
// above the screen.
export function HierarchyLayout({
  children,
  narrow,
  autoSaveId,
  selectionParams,
  clearedParams,
  railSelection,
  treeMenu,
  opensToLink,
}: HierarchyLayoutProps) {
  // Tailwind's `lg`.
  const wide = useMediaQuery("(min-width: 64rem)");
  // The tree's search, which ⌘K opens anywhere on the screen but in another
  // tree with a search, the hierarchy first where it is collapsed to its
  // rail.
  const hierarchy = useRef<PanelImperativeHandle>(null);
  const openSearch = useOpenSearch();
  const treeSearch = useSearchState(HIERARCHY_SEARCH, openSearch);
  const openTreeSearch = () => {
    if (hierarchy.current?.isCollapsed()) hierarchy.current.expand();
    treeSearch.open();
  };
  const onShortcut = useEffectEvent(openTreeSearch);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // Another tree opened its own.
      if (event.defaultPrevented || !isSearchShortcut(event)) return;
      event.preventDefault();
      onShortcut();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  const searches: TreeSearches = {
    openSearch,
    searchHierarchy: (text) => {
      treeSearch.setText(text);
      openTreeSearch();
    },
  };
  const layout = wide ? (
    <WideLayout
      hierarchy={hierarchy}
      treeSearch={treeSearch}
      autoSaveId={autoSaveId}
      selectionParams={selectionParams}
      clearedParams={clearedParams}
      railSelection={railSelection}
      treeMenu={treeMenu}
      opensToLink={opensToLink}
    >
      {children}
    </WideLayout>
  ) : (
    <div className="text-fg grid w-full grid-cols-1 gap-3">
      {/* As tall as the space it is given, scrolling on its own. */}
      <div className="relative h-full min-h-[480px] min-w-0">
        <div className="absolute inset-0">
          <HierarchyTree
            selectionParams={selectionParams}
            clearedParams={clearedParams}
            menu={treeMenu}
            opensToLink={opensToLink}
            treeSearch={treeSearch}
          />
        </div>
      </div>
      {narrow}
    </div>
  );
  return <TreeSearchesContext value={searches}>{layout}</TreeSearchesContext>;
}

// The width of the collapsed hierarchy.
const RAIL_WIDTH = 28;

type WideLayoutProps = Omit<HierarchyLayoutProps, "narrow"> & {
  // The hierarchy's panel.
  hierarchy: RefObject<PanelImperativeHandle | null>;
  treeSearch: SearchState;
};

// The split is moved by the user (and remembered by the browser, the
// hierarchy's collapse too). The hierarchy collapses to a rail, to make room
// for the screen: with its button, by dragging the splitter to the edge, or
// by double-clicking the splitter; the rail, or a double-click, brings it
// back.
function WideLayout({
  children,
  autoSaveId,
  selectionParams,
  clearedParams,
  railSelection,
  treeMenu,
  opensToLink,
  hierarchy,
  treeSearch,
}: WideLayoutProps) {
  const navigate = useNavigate();
  const search: { hierarchy_collapsed?: unknown } = useSearch({
    strict: false,
  });
  const wanted = search.hierarchy_collapsed === true;
  // The panel's own state, for the rail; the URL says what it should be.
  const [collapsed, setCollapsed] = useState(false);
  const last = useRef<boolean | null>(null);
  const collapse = () => hierarchy.current?.collapse();
  const expand = () => hierarchy.current?.expand();
  // The URL wins: a link (or Back) collapses or expands the panel, whatever
  // the browser remembered of the layout.
  useEffect(() => {
    const panel = hierarchy.current;
    if (!panel) return;
    if (wanted && !panel.isCollapsed()) panel.collapse();
    else if (!wanted && panel.isCollapsed()) panel.expand();
  }, [hierarchy, wanted]);
  // A collapse or an expansion the user makes goes into the URL
  // (`hierarchy_collapsed`), view state that replaces the history entry; one
  // the URL asked for (a link) is in it already.
  const resized = async (size: PanelSize) => {
    const now = size.asPercentage === 0;
    if (last.current === now) return;
    last.current = now;
    setCollapsed(now);
    // A collapsed hierarchy takes its search with it.
    if (now) treeSearch.close();
    if (now === wanted) return;
    await navigate({
      to: ".",
      resetScroll: false,
      search: (previous: Record<string, unknown>) => ({
        ...previous,
        hierarchy_collapsed: now || undefined,
      }),
      ...VIEW_STATE,
    } as never);
  };
  return (
    <div className="text-fg flex h-full w-full min-w-0">
      {collapsed && (
        <HierarchyRail onExpand={expand}>{railSelection}</HierarchyRail>
      )}
      <ResizablePanelGroup orientation="horizontal" autoSaveId={autoSaveId}>
        <ResizablePanel
          panelRef={hierarchy}
          id="tree"

          // Narrow by default: the screen gets the room (a layout the
          // browser kept wins).
          defaultSize="30%"
          minSize="20%"
          collapsible
          collapsedSize={0}
          onResize={resized}
        >
          {!collapsed && (
            <div className="relative h-full min-w-0">
              <div className="absolute inset-0">
                <HierarchyTree
                  onCollapse={collapse}
                  selectionParams={selectionParams}
                  clearedParams={clearedParams}
                  menu={treeMenu}
                  opensToLink={opensToLink}
                  treeSearch={treeSearch}
                />
              </div>
            </div>
          )}
        </ResizablePanel>
        <ResizableHandle
          aria-label="Resize the hierarchy"
          title="Drag to resize, double-click to collapse or expand the hierarchy"
          className={
            collapsed
              ? "mr-0.5 ml-1.5 w-1.5 rounded-[4px] after:absolute after:-inset-x-[3px] after:inset-y-0"
              : "mx-0.5 w-1.5 rounded-[4px] after:absolute after:-inset-x-[3px] after:inset-y-0"
          }
          onDoubleClick={collapsed ? expand : collapse}
        />
        <ResizablePanel id="screen" defaultSize="70%" minSize="20%">
          {children}
        </ResizablePanel>
      </ResizablePanelGroup>
    </div>
  );
}

type HierarchyRailProps = {
  onExpand: () => void;
  // The selection's name, written upwards.
  children: ReactNode;
};

// The collapsed hierarchy: a narrow bar that brings it back, naming the
// selection.
function HierarchyRail({ onExpand, children }: HierarchyRailProps) {
  return (
    <button
      type="button"
      aria-label="Expand the hierarchy"
      title="Expand the hierarchy"
      onClick={onExpand}
      style={{ width: RAIL_WIDTH }}
      className="bg-panel border-border-strong hover:bg-state-hover text-fg-muted flex h-full shrink-0 flex-col items-center gap-2 overflow-hidden rounded-[8px] border py-2 shadow-[var(--hg-shadow)]"
    >
      <PanelLeftOpen aria-hidden className="size-4 shrink-0" />
      <span className="rotate-180 font-mono text-[12px] tracking-[0.06em] uppercase [writing-mode:vertical-rl]">
        Hierarchy
      </span>
      {children}
    </button>
  );
}

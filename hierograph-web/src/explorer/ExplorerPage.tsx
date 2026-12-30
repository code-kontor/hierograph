import { Pane } from "@/design-system/layout/Pane";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/design-system/ui/resizable";
import { HierarchyLayout } from "@/hierarchy/HierarchyLayout";

import { SourcePane } from "./SourceView";

// Whether the explorer screen is in the header. Switched off, its route goes
// to the start screen.
export const EXPLORER_SCREEN_ENABLED = true;

// The explorer screen: laid out as the start screen, the hierarchy tree of
// the current hierarchy view on the left and two panes beside it, one above
// the other: the source of the type selected in the tree, and below it a
// placeholder.
export function ExplorerPage() {
  return (
    <HierarchyLayout
      autoSaveId="explorer-columns"
      opensToLink
      narrow={
        <>
          <div className="h-[420px]">
            <SourcePane />
          </div>
          <div className="h-[320px]">
            <PlaceholderPane title="Lower pane" />
          </div>
        </>
      }
    >
      <ResizablePanelGroup orientation="vertical" autoSaveId="explorer-panes">
        <ResizablePanel id="source" defaultSize="40%" minSize="20%">
          <SourcePane />
        </ResizablePanel>
        <ResizableHandle
          aria-label="Resize the lower pane"
          // Drawn 6 px; the pointer finds it in 12 px.
          className="my-0.5 rounded-[4px] after:absolute after:inset-x-0 after:-inset-y-[3px] aria-[orientation=horizontal]:h-1.5"
        />
        <ResizablePanel id="lower" defaultSize="60%" minSize="15%">
          <PlaceholderPane title="Lower pane" />
        </ResizablePanel>
      </ResizablePanelGroup>
    </HierarchyLayout>
  );
}

type PlaceholderPaneProps = {
  title: string;
};

// A pane still to be built: its title, and a note in its middle.
function PlaceholderPane({ title }: PlaceholderPaneProps) {
  return (
    <Pane title={title} bodyClassName="flex items-center justify-center">
      <p role="note" aria-label={title} className="text-fg-subtle text-[12px]">
        Placeholder: not built yet.
      </p>
    </Pane>
  );
}

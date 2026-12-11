import type { ReactNode } from "react";

import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/design-system/ui/resizable";

type TwoOneSplitLayoutProps = {
  topLeft: ReactNode;
  topRight: ReactNode;
  bottom: ReactNode;
};

export function TwoOneSplitLayout({
  topLeft,
  topRight,
  bottom,
}: TwoOneSplitLayoutProps) {
  return (
    <ResizablePanelGroup
      orientation="vertical"
      autoSaveId="dependencies-2-1-v2"
      className="h-full"
    >
      <ResizablePanel defaultSize="60%" minSize="20%">
        <ResizablePanelGroup
          orientation="horizontal"
          autoSaveId="dependencies-2-1-top-v2"
        >
          <ResizablePanel defaultSize="33%" minSize="15%">
            {topLeft}
          </ResizablePanel>
          <ResizableHandle withHandle />
          <ResizablePanel defaultSize="67%" minSize="15%">
            {topRight}
          </ResizablePanel>
        </ResizablePanelGroup>
      </ResizablePanel>
      <ResizableHandle withHandle />
      <ResizablePanel defaultSize="40%" minSize="15%">
        {bottom}
      </ResizablePanel>
    </ResizablePanelGroup>
  );
}

import {
  Group,
  Panel,
  Separator,
  useDefaultLayout,
} from "react-resizable-panels";

import { cn } from "@/design-system/cn";

type ResizablePanelGroupProps = Omit<
  React.ComponentProps<typeof Group>,
  "defaultLayout" | "onLayoutChanged"
> & {
  // Remembers the layout between page loads, in localStorage, under this id.
  autoSaveId: string;
};

function ResizablePanelGroup({
  autoSaveId,
  className,
  ...props
}: ResizablePanelGroupProps) {
  const { defaultLayout, onLayoutChanged } = useDefaultLayout({
    id: autoSaveId,
  });
  return (
    <Group
      className={cn("h-full w-full", className)}
      defaultLayout={defaultLayout}
      onLayoutChanged={onLayoutChanged}
      {...props}
    />
  );
}

// Sizes are percentages of the group as strings ("30%"): plain numbers are
// pixels.
const ResizablePanel = Panel;

type ResizableHandleProps = React.ComponentProps<typeof Separator> & {
  withHandle?: boolean;
};

// The separator's `aria-orientation` is that of its line: `vertical` between
// the panels of a horizontal group, `horizontal` in a vertical one.
function ResizableHandle({
  withHandle,
  className,
  ...props
}: ResizableHandleProps) {
  return (
    <Separator
      className={cn(
        "group/handle hover:bg-state-hover focus-visible:ring-ring relative flex w-2.5 cursor-col-resize items-center justify-center bg-transparent transition-colors focus-visible:ring-1 focus-visible:outline-none aria-[orientation=horizontal]:h-2.5 aria-[orientation=horizontal]:w-full aria-[orientation=horizontal]:cursor-row-resize",
        className,
      )}
      {...props}
    >
      {withHandle && (
        <div className="bg-border-strong h-[30px] w-0.5 rounded-full group-aria-[orientation=horizontal]/handle:h-0.5 group-aria-[orientation=horizontal]/handle:w-[30px]" />
      )}
    </Separator>
  );
}

export { ResizableHandle, ResizablePanel, ResizablePanelGroup };

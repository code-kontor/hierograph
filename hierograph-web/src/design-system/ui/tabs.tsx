import { Tabs as TabsPrimitive } from "radix-ui";
import * as React from "react";

import { cn } from "@/design-system/cn";

function Tabs({
  className,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Root>) {
  return (
    <TabsPrimitive.Root
      data-slot="tabs"
      className={cn("flex flex-col", className)}
      {...props}
    />
  );
}

function TabsList({
  className,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.List>) {
  return (
    <TabsPrimitive.List
      data-slot="tabs-list"
      className={cn("flex items-stretch", className)}
      {...props}
    />
  );
}

function TabsTrigger({
  className,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Trigger>) {
  return (
    <TabsPrimitive.Trigger
      data-slot="tabs-trigger"
      // In the style of a pane's title (Pane), as tabs stand in a title bar:
      // the chosen one in full colour and underlined, no accent.
      className={cn(
        "text-fg-muted flex h-full cursor-pointer items-center px-3 font-mono text-[12px] tracking-[0.06em] uppercase",
        "hover:text-fg",
        "data-[state=active]:text-fg data-[state=active]:shadow-[inset_0_-2px_0_currentColor]",
        "focus-visible:shadow-[inset_0_0_0_2px_var(--hg-accent)] focus-visible:outline-none",
        "disabled:pointer-events-none disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}

function TabsContent({
  className,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Content>) {
  return (
    <TabsPrimitive.Content
      data-slot="tabs-content"
      className={cn(
        "focus-visible:outline-none data-[state=inactive]:hidden",
        className,
      )}
      {...props}
    />
  );
}

export { Tabs, TabsList, TabsTrigger, TabsContent };

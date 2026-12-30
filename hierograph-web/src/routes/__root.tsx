import type { QueryClient } from "@tanstack/react-query";
import {
  createRootRouteWithContext,
  Outlet,
  retainSearchParams,
} from "@tanstack/react-router";

import { EXPLORER_SCREEN_ENABLED } from "@/explorer/ExplorerPage";
import { AppFrame } from "@/frame/AppFrame";
import type { Screen } from "@/frame/screens";
import { STATUS_TABS, type StatusTab } from "@/frame/ServerStatus";
import { SELECTION_PARAMS } from "@/hierarchy/selection";
import { parseEnum } from "@/routing/searchCodec";
import {
  START_SELECTION_PARAMS,
  VIEW_INDEPENDENT_PARAMS,
} from "@/start/StartPage";
import {
  STRUCTURE_SCREEN_ENABLED,
  STRUCTURE_SELECTION_PARAMS,
} from "@/structure/StructurePage";

// The screens of the UI, in navigation order. A new screen adds its route and
// an entry here; the frame never imports a screen. Both screens have the
// hierarchy tree, and its selection goes along when switching between them.
// The structure and explorer screens are left out while they are switched off
// (`STRUCTURE_SCREEN_ENABLED`, `EXPLORER_SCREEN_ENABLED`).
const ALL_SCREENS: readonly Screen[] = [
  {
    path: "/",
    label: "Dependencies",
    needsGraph: false,
    // The kind filter and a chosen direction view survive another view; the
    // ignored and kept nodes don't.
    keepOnViewChange: VIEW_INDEPENDENT_PARAMS,
    sharedParams: SELECTION_PARAMS,
    dependsOnShared: START_SELECTION_PARAMS,
    helpUrl: "https://hierograph.io/web-ui/dependency-explorer/",
  },
  {
    path: "/structure",
    label: "Structure",
    needsGraph: true,
    sharedParams: SELECTION_PARAMS,
    dependsOnShared: STRUCTURE_SELECTION_PARAMS,
  },
  {
    path: "/explorer",
    label: "Explorer",
    needsGraph: false,
    sharedParams: SELECTION_PARAMS,
  },
];

const SCREENS: readonly Screen[] = ALL_SCREENS.filter(
  (screen) =>
    (STRUCTURE_SCREEN_ENABLED || screen.path !== "/structure") &&
    (EXPLORER_SCREEN_ENABLED || screen.path !== "/explorer"),
);

// Frame-level search params only: `view`, the hierarchy view every screen
// answers in, and `status`, the open tab of the header's status panel
// (`graph`, `workspace`, `server`, `jvm`; the panel is closed without it, and
// an unknown value is dropped). Each screen validates its own params in its
// route.
type RootSearch = {
  view?: string;
  status?: StatusTab;
};

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()(
  {
    validateSearch: (search: Record<string, unknown>): RootSearch => ({
      view: parseView(search.view),
      status: parseEnum(search.status, STATUS_TABS),
    }),
    search: {
      // The hierarchy view survives switching screens.
      middlewares: [retainSearchParams(["view"])],
    },
    component: RootLayout,
  },
);

function parseView(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function RootLayout() {
  return (
    <AppFrame screens={SCREENS}>
      <Outlet />
    </AppFrame>
  );
}

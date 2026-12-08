import type { LinkProps } from "@tanstack/react-router";

// A screen the frame shows: its route, its label in the navigation, and whether
// it needs a loaded graph. The frame shows a message instead of a screen that
// needs a graph while none is loaded. The routes pass the list of screens to
// the frame, so the frame never imports a screen. `keepOnViewChange` names the
// search params that don't depend on the hierarchy view (the start screen's
// tab): choosing another view keeps them; all others are the new view's own.
// `sharedParams` names the params a screen shares with others (the hierarchy
// tree's selection): switching between two screens that share one takes its
// value along; `dependsOnShared` the screen's own params that belong to them,
// dropped when a switch brings other values. `helpUrl` is the screen's page in
// the documentation, opened from the help icon at the header's right end.
export type Screen = {
  path: NonNullable<LinkProps["to"]>;
  label: string;
  needsGraph: boolean;
  keepOnViewChange?: readonly string[];
  sharedParams?: readonly string[];
  dependsOnShared?: readonly string[];
  helpUrl?: string;
};

// The params to open `target` with, coming from `current` with the params
// `own`: as `target` was last left (`remembered`), with the values of the
// params both share taken along; if that changes any, without what `target`
// derived from the old ones.
export function switchParams(
  current: Screen | undefined,
  own: Record<string, unknown>,
  target: Screen,
  remembered: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const base = remembered ?? {};
  if (current === undefined || current.path === target.path) return base;
  const shared = (target.sharedParams ?? []).filter((param) =>
    current.sharedParams?.includes(param),
  );
  const changed = shared.some(
    (param) => JSON.stringify(base[param]) !== JSON.stringify(own[param]),
  );
  if (!changed) return base;
  const dropped = new Set([...shared, ...(target.dependsOnShared ?? [])]);
  return {
    ...Object.fromEntries(
      Object.entries(base).filter(([param]) => !dropped.has(param)),
    ),
    ...Object.fromEntries(
      shared
        .filter((param) => own[param] !== undefined)
        .map((param) => [param, own[param]]),
    ),
  };
}

// The screen `pathname` belongs to: the one with the longest matching path.
export function currentScreen(
  screens: readonly Screen[],
  pathname: string,
): Screen | undefined {
  const path = normalize(pathname);
  let best: Screen | undefined;
  for (const screen of screens) {
    const screenPath = normalize(String(screen.path));
    const matches =
      screenPath === "/"
        ? path === "/"
        : path === screenPath || path.startsWith(`${screenPath}/`);
    if (matches && (!best || screenPath.length > String(best.path).length)) {
      best = screen;
    }
  }
  return best;
}

function normalize(path: string): string {
  const trimmed = path.replace(/\/+$/, "");
  return trimmed === "" ? "/" : trimmed;
}

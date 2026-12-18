import { useLocation, useNavigate, useRouter } from "@tanstack/react-router";
import { useEffect, useRef } from "react";

import { VIEW_STATE } from "@/frame/history";

const PARAM = "expanded_ids";

// Undo and Redo (Back, Forward, a jump in the history menu) leave the
// hierarchy's open rows as they are (WP1, D2): the entry stepped to gets
// the open rows of the one left, written into it (replacing it). The
// trees' open rows and the list's groups come from the entry.
export function useKeepHierarchyExpansion() {
  const router = useRouter();
  const navigate = useNavigate();
  // The entry and its open rows from one location: the matched search may
  // still be the entry before for a render.
  const current = useLocation({
    select: (location) =>
      JSON.stringify(
        (location.search as Record<string, unknown>)[PARAM] ?? null,
      ),
  });
  // Each entry, so a step to one with the same open rows settles too.
  const entry = useLocation({
    select: (location) =>
      String(
        (location.state as { __TSR_key?: unknown }).__TSR_key ?? location.href,
      ),
  });
  // The open rows as last shown, and those to keep across a step.
  const shown = useRef(current);
  const kept = useRef<string | null>(null);
  useEffect(
    () =>
      router.history.subscribe(({ action }) => {
        // Back, Forward, and a jump (`GO`, which the type leaves out).
        if (action.type !== "PUSH" && action.type !== "REPLACE") {
          kept.current = shown.current;
        }
      }),
    [router],
  );
  useEffect(() => {
    const keep = kept.current;
    kept.current = null;
    if (keep === null || keep === current) {
      shown.current = current;
      return;
    }
    shown.current = keep;
    const value = JSON.parse(keep) as unknown;
    navigate({
      to: ".",
      resetScroll: false,
      search: (previous: Record<string, unknown>) => ({
        ...previous,
        [PARAM]: value ?? undefined,
      }),
      ...VIEW_STATE,
    } as never).catch((error: unknown) => console.error(error));
  }, [entry, current, navigate]);
}

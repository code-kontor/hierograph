import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router";
import { describe, expect, it } from "vitest";

import { routerParseSearch, routerStringifySearch } from "./searchCodec";

// This test builds its own router with its own search shape, so the app's
// registered route types (which know only `view`) don't apply.
const ids = (subject_ids: string[]) => ({ subject_ids }) as never;

// A browser test: without a DOM (the unit project), the router takes itself
// for a server, where navigate() does nothing.
describe("router integration (memory history)", () => {
  it("pushes per committed selection but replaces a toggle", async () => {
    const rootRoute = createRootRoute({
      validateSearch: (search: Record<string, unknown>) =>
        search as { subject_ids?: string[]; tab?: string },
    });
    const router = createRouter({
      routeTree: rootRoute,
      history: createMemoryHistory({ initialEntries: ["/"] }),
      parseSearch: routerParseSearch,
      stringifySearch: routerStringifySearch,
    });
    await router.load();

    const startLength = router.history.length;

    // Selection chain A → A,B → A,B,C — each a pushed history entry.
    await router.navigate({ to: "/", search: ids(["A"]) });
    await router.navigate({ to: "/", search: ids(["A", "B"]) });
    await router.navigate({
      to: "/",
      search: ids(["A", "B", "C"]),
    });
    expect(router.state.location.search.subject_ids).toEqual(["A", "B", "C"]);
    expect(router.history.length).toBe(startLength + 3);

    // A toggle replaces — the URL updates but no new history entry appears.
    await router.navigate({
      to: "/",
      search: ((prev: Record<string, unknown>) => ({
        ...prev,
        tab: "paths",
      })) as never,
      replace: true,
    });
    expect(router.state.location.search.tab).toBe("paths");
    expect(router.history.length).toBe(startLength + 3);
  });
});

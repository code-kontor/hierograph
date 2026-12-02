// The links the agent shows (#78): the server pushes them to every open tab
// over `/ui-events` (Server-Sent Events: one way, server to browser; the
// browser reconnects on its own), and the tab loads each as a new page. Back
// returns to what was shown before, and the screen opens its trees for the
// link as for any other.
export const UI_EVENTS_PATH = "/ui-events";

// The page to load for a link the server sent: the part of a UI URL after
// its base (`?selected_ids=42`), resolved against this tab's own origin and
// base, so it works on the dev server too. A link that would leave the UI is
// refused (`null`).
export function linkTarget(
  link: string,
  origin: string,
  base: string,
): string | null {
  let url: URL;
  try {
    url = new URL(link, origin + base);
  } catch {
    return null;
  }
  if (url.origin !== origin || !url.pathname.startsWith(base)) return null;
  return url.href;
}

// Follows the server's links in this tab; returns the function that stops.
export function followUiEvents(): () => void {
  const source = new EventSource(UI_EVENTS_PATH);
  source.addEventListener("navigate", (event) => {
    const target = linkTarget(
      String(event.data),
      window.location.origin,
      import.meta.env.BASE_URL,
    );
    if (target !== null) window.location.assign(target);
  });
  return () => source.close();
}

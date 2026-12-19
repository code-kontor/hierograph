import { createContext, type ReactNode, use } from "react";

// A dependency drawn as an arc, seen from the selected rows: one they use
// (outgoing) or one on them (incoming). `source` depends on `target`.
export type SelectionArc = {
  source: string;
  target: string;
  direction: "incoming" | "outgoing";
};

// What a screen does with a click on an arc (#95): it never changes the
// tree's selection; the screen narrows its own view to the dependency, or
// widens it again for the arc that does that already.
export type ArcPicking = {
  // Whether the screen shows this dependency, among those it narrows to.
  isPicked: (arc: SelectionArc) => boolean;
  // Whether picks narrow the screen's view and leave this dependency out:
  // its arc dims (WP4).
  isMuted: (arc: SelectionArc) => boolean;
  // Whether the screen shows this dependency alone.
  isAlone: (arc: SelectionArc) => boolean;
  // A plain click: shows just this dependency, or, if it does, all again.
  // With ⌘ or Ctrl (`add`): adds it to what is shown, or takes it out.
  toggle: (arc: SelectionArc, add: boolean) => Promise<void>;
};

// How a screen wants the tree's arcs drawn: which direction is in front (the
// other dimmed), which kinds of references they count (`null`: all), and what
// a click on an arc does (nothing without).
export type ArcSettings = {
  mode: "incoming" | "both" | "outgoing";
  kinds: string[] | null;
  picking?: ArcPicking;
  // What Esc undoes before it clears the selection (the screen's picks);
  // `undefined` while there is nothing to step back from.
  stepBack?: () => Promise<void>;
};

const DEFAULT_SETTINGS: ArcSettings = { mode: "both", kinds: null };

const ArcSettingsContext = createContext<ArcSettings>(DEFAULT_SETTINGS);

type ArcSettingsProviderProps = {
  settings: ArcSettings;
  children: ReactNode;
};

// A screen with a direction view or a kind filter hands them to the tree's
// arcs; without, both directions and all kinds.
export function ArcSettingsProvider({
  settings,
  children,
}: ArcSettingsProviderProps) {
  return <ArcSettingsContext value={settings}>{children}</ArcSettingsContext>;
}

export function useArcSettings(): ArcSettings {
  return use(ArcSettingsContext);
}

import { createContext, type ReactNode, use } from "react";

// How a screen wants the tree's arcs drawn: which direction is in front (the
// other dimmed) and which kinds of references they count (`null`: all).
export type ArcSettings = {
  mode: "incoming" | "both" | "outgoing";
  kinds: string[] | null;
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

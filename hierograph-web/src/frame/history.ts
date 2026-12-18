import { useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";

// The page's history in two classes of state (WP1). Navigation state, what
// the page shows (the hierarchy view, the selection, picks, ignores, the
// kind filter, the Focus, the direction), is a step of its own: it pushes a
// history entry with a label, which Undo and Redo name. View state, how it
// is laid out (open rows and groups, the list's tab, grouping and sort, the
// status panel, the hierarchy's collapse), replaces the current entry.

// The label's key in `history.state`.
const LABEL_KEY = "hierographStep";

// A navigation step's options for `navigate`: a history entry of its own,
// labelled at the time of the action (`Pick hierograph-graphstore in Uses`).
export function historyStep(label: string) {
  return { replace: false, state: historyStepState(label) } as const;
}

// A link's `state`: the label of the step it makes (`Open Structure`).
export function historyStepState(label: string) {
  return { [LABEL_KEY]: label };
}

// A change of view state: it replaces the current entry.
export const VIEW_STATE = { replace: true } as const;

// The labels of the tab's history, by the router's index of the entry
// (`__TSR_index`): the History API can't list the entries, so the labels
// are kept in `sessionStorage`, which lives as long as the tab's history.
// Each with the entry's key (`__TSR_key`): a page opened anew in the tab
// starts a history the stored labels don't describe.
const STORAGE_KEY = "hierograph.history";

type StoredStep = { label: string; key: string | undefined };

type StoredSteps = Record<number, StoredStep>;

function loadSteps(): StoredSteps {
  try {
    const stored = sessionStorage.getItem(STORAGE_KEY);
    return stored === null ? {} : (JSON.parse(stored) as StoredSteps);
  } catch {
    return {};
  }
}

function saveSteps(steps: StoredSteps) {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(steps));
  } catch {
    // A full or blocked storage costs the labels, not the history.
  }
}

// The router's index of an entry.
export function historyIndex(state: unknown): number {
  const index = (state as { __TSR_index?: unknown } | undefined)?.__TSR_index;
  return typeof index === "number" ? index : 0;
}

function keyOf(state: unknown): string | undefined {
  const key = (state as { __TSR_key?: unknown } | undefined)?.__TSR_key;
  return typeof key === "string" ? key : undefined;
}

function labelOf(state: unknown): string | undefined {
  const label = (state as Record<string, unknown> | undefined)?.[LABEL_KEY];
  return typeof label === "string" ? label : undefined;
}

// The steps before `index`, kept.
function stepsBefore(steps: StoredSteps, index: number): StoredSteps {
  return Object.fromEntries(
    Object.entries(steps).filter(([at]) => Number(at) < index),
  );
}

// The stored steps, if they describe the current entry (a reload, or Back
// into the page); otherwise only those before it, and the entry itself.
function currentSteps(state: unknown): StoredSteps {
  const index = historyIndex(state);
  const key = keyOf(state);
  const steps = loadSteps();
  if (steps[index]?.key === key) return steps;
  const kept: StoredSteps = {
    ...stepsBefore(steps, index),
    [index]: { label: labelOf(state) ?? EARLIER_STEP, key },
  };
  saveSteps(kept);
  return kept;
}

// An entry with no label: one from before the list was kept, or one a link
// made.
export const EARLIER_STEP = "Earlier step";

export type HistorySteps = {
  // The current entry's index; its step is what Undo takes back.
  index: number;
  // The newest entry Redo reaches.
  top: number;
  label: (index: number) => string;
};

// Records each pushed entry's label, drops the labels of the entries a push
// cuts off, and follows Back and Forward (the browser's too): the index is
// the entry's own, so they stay in step.
export function useHistorySteps(): HistorySteps {
  const router = useRouter();
  const [position, setPosition] = useState(() => {
    const index = historyIndex(router.history.location.state);
    const steps = currentSteps(router.history.location.state);
    return { index, steps };
  });
  useEffect(
    () =>
      router.history.subscribe(({ location, action }) => {
        const index = historyIndex(location.state);
        if (action.type !== "PUSH") {
          setPosition((current) => ({ ...current, index }));
          return;
        }
        const steps: StoredSteps = {
          ...stepsBefore(loadSteps(), index),
          [index]: {
            label: labelOf(location.state) ?? EARLIER_STEP,
            key: keyOf(location.state),
          },
        };
        saveSteps(steps);
        setPosition({ index, steps });
      }),
    [router],
  );
  const { index, steps } = position;
  const known = Object.keys(steps).map(Number);
  return {
    index,
    top: Math.max(index, ...known),
    label: (at) => steps[at]?.label ?? EARLIER_STEP,
  };
}

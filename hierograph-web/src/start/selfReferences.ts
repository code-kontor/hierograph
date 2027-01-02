import { useNavigate, useSearch } from "@tanstack/react-router";

import { historyStep } from "@/frame/history";

// The selection's self-references (#110): the dependencies with both ends in
// it (a group's: also those between its nodes). Left out, shown with the
// others, or shown alone. A self-reference is incoming and outgoing at once:
// it is in both sets, in both lists, and its ends are in `Used by` and
// `Uses` too. Not a filter: a filter narrows a set, this says what is in it.
export const SELF_REFERENCES = ["exclude", "include", "only"] as const;
export type SelfReferences = (typeof SELF_REFERENCES)[number];

// In the URL (`include`, `only`); without the param they are left out.
export const SELF_REFERENCES_PARAM = "dependency_self_references";

// The param as the start route validates it: an unknown value, and the
// default, dropped.
export function parseSelfReferences(
  value: unknown,
): Exclude<SelfReferences, "exclude"> | undefined {
  return value === "include" || value === "only" ? value : undefined;
}

export function useSelfReferences(): SelfReferences {
  const search: Record<string, unknown> = useSearch({ strict: false });
  return parseSelfReferences(search[SELF_REFERENCES_PARAM]) ?? "exclude";
}

const STEPS: Record<SelfReferences, string> = {
  exclude: "Self-references: hidden",
  include: "Self-references: shown",
  only: "Self-references: only",
};

// Chooses what to do with them, a history step.
export function useSetSelfReferences(): (
  next: SelfReferences,
) => Promise<void> {
  const navigate = useNavigate();
  return async (next) => {
    await navigate({
      to: ".",
      resetScroll: false,
      search: (previous: Record<string, unknown>) => ({
        ...previous,
        [SELF_REFERENCES_PARAM]: parseSelfReferences(next),
      }),
      ...historyStep(STEPS[next]),
    } as never);
  };
}

// The requests' variable: none for the default, so the request is the one
// without the choice.
export function selfReferencesVariable(self: SelfReferences): {
  selfReferences?: "INCLUDE" | "ONLY";
} {
  if (self === "exclude") return {};
  return { selfReferences: self === "include" ? "INCLUDE" : "ONLY" };
}

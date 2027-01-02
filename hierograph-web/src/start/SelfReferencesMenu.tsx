import { twMerge } from "tailwind-merge";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  ghostIconTriggerClassName,
} from "@/design-system/ui/dropdown-menu";

import {
  SELF_REFERENCES,
  type SelfReferences,
  useSelfReferences,
  useSetSelfReferences,
} from "./selfReferences";

const LABELS: Record<SelfReferences, string> = {
  exclude: "Hide",
  include: "Show",
  only: "Show nothing else",
};

const NAMES: Record<SelfReferences, string> = {
  exclude: "Self-references: hidden",
  include: "Self-references: shown",
  only: "Self-references: nothing else shown",
};

// What the button says: its state in a word, also while they are hidden.
const STATES: Record<SelfReferences, string> = {
  exclude: "off",
  include: "on",
  only: "only",
};

// The menu of the selection's self-references (#110) in the dependency
// pane's header, beside the kind filter: `Self: off`, in words, as no icon
// says both what it is and that it is off; on the filter's blue while it
// isn't the default.
export function SelfReferencesMenu() {
  const self = useSelfReferences();
  const setSelf = useSetSelfReferences();
  const change = async (value: string) => {
    const next = SELF_REFERENCES.find((candidate) => candidate === value);
    if (next && next !== self) await setSelf(next);
  };
  const items = SELF_REFERENCES.map((option) => (
    <DropdownMenuRadioItem key={option} value={option}>
      {LABELS[option]}
    </DropdownMenuRadioItem>
  ));
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={NAMES[self]}
          title={`${NAMES[self]}. Dependencies from the selection to itself.`}
          className={twMerge(
            ghostIconTriggerClassName,
            "mr-1.5 w-auto shrink-0 px-1.5 text-[12px] whitespace-nowrap normal-case",
            self !== "exclude" &&
              "bg-state-selected-bg text-state-selected-fg hover:bg-state-selected-bg font-semibold",
          )}
        >
          {`Self: ${STATES[self]}`}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        aria-label="Self-references"
        // Esc closes the menu, not the selection.
        onEscapeKeyDown={(event) => event.stopPropagation()}
      >
        <DropdownMenuLabel>Self-references</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={self} onValueChange={change}>
          {items}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

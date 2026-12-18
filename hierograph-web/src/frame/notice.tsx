import { useRouter } from "@tanstack/react-router";
import { Info, Undo2, X } from "lucide-react";
import { Popover as PopoverPrimitive } from "radix-ui";
import {
  createContext,
  type ReactNode,
  use,
  useEffect,
  useRef,
  useState,
} from "react";
import { twMerge } from "tailwind-merge";

import { ghostIconTriggerClassName } from "@/design-system/ui/dropdown-menu";

// How long a notice stays, unless the next step takes it first; the
// countdown bar's animation (`--animate-notice-countdown`) runs as long.
const NOTICE_MS = 6000;

// Where the notice points: the element that caused it (the row clicked),
// looked up again as it moves; null when it isn't drawn.
type NoticeAnchor = () => Element | null;

// `detail`: why, in a sentence below the text.
type NoticeOptions = { anchor?: NoticeAnchor; detail?: string };

type Notice = {
  id: number;
  text: string;
  detail: string | null;
  anchor: NoticeAnchor | null;
};

type NoticeState = {
  notice: Notice | null;
  // The pointer is over it: it stays until the pointer leaves, then has its
  // full time again.
  held: boolean;
  notify: (text: string, options?: NoticeOptions) => void;
  dismiss: () => void;
  hold: (held: boolean) => void;
};

const NoticeContext = createContext<NoticeState>({
  notice: null,
  held: false,
  notify: () => undefined,
  dismiss: () => undefined,
  hold: () => undefined,
});

type NoticeProviderProps = { children: ReactNode };

// A step's side effect the user didn't ask for by name (WP2, "no silent
// drops"): `hierograph-server left the selection · Undo`. One at a time,
// gone after 6 s or with the next step (a push, Undo, Redo, a jump). With
// an anchor it shows beside what caused it (the row clicked), below it or,
// with no room there, above; without one a screen shows it where it acts
// (`NoticeLine`). Either way one live region, always there, announces it.
export function NoticeProvider({ children }: NoticeProviderProps) {
  const router = useRouter();
  const [notice, setNotice] = useState<Notice | null>(null);
  const [held, setHeld] = useState(false);
  const next = useRef(0);
  useEffect(
    () =>
      router.history.subscribe(({ action }) => {
        if (action.type !== "REPLACE") setNotice(null);
      }),
    [router],
  );
  useEffect(() => {
    if (notice === null || held) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice, held]);
  const notify = (text: string, options?: NoticeOptions) => {
    next.current += 1;
    setHeld(false);
    // An anchor that isn't drawn leaves the notice to its screen's place.
    const anchor =
      options?.anchor !== undefined && options.anchor() !== null
        ? options.anchor
        : null;
    setNotice({
      id: next.current,
      text,
      detail: options?.detail ?? null,
      anchor,
    });
  };
  const dismiss = () => setNotice(null);
  return (
    <NoticeContext value={{ notice, held, notify, dismiss, hold: setHeld }}>
      {children}
      <div role="status" aria-live="polite" className="sr-only">
        {notice && [notice.text, notice.detail].filter(Boolean).join(". ")}
      </div>
      {notice?.anchor && (
        <AnchoredNotice notice={notice} anchor={notice.anchor} />
      )}
    </NoticeContext>
  );
}

// Tells the user what the step they just took also did; call it after the
// step's navigation. `anchor` places it at what caused it.
export function useNotify(): (text: string, options?: NoticeOptions) => void {
  return use(NoticeContext).notify;
}

// The notice where a screen shows notices that point at nothing; over its
// content, so nothing moves when it comes and goes.
export function NoticeLine() {
  const { notice } = use(NoticeContext);
  return notice !== null && notice.anchor === null ? (
    <NoticeCard notice={notice} />
  ) : null;
}

type AnchoredNoticeProps = { notice: Notice; anchor: NoticeAnchor };

// The notice as a popover at its anchor, with an arrow to it. It follows
// the anchor as its pane scrolls and hides while the anchor is scrolled
// out of sight; it takes no focus, and Escape or a press elsewhere closes
// it.
function AnchoredNotice({ notice, anchor }: AnchoredNoticeProps) {
  const { dismiss } = use(NoticeContext);
  // Kept from the last time the anchor was drawn, should it go.
  const last = useRef(new DOMRect());
  const virtual = useRef({
    getBoundingClientRect: () => {
      const element = anchor();
      if (element !== null) last.current = element.getBoundingClientRect();
      return last.current;
    },
    // Floating UI watches this element's scrolling ancestors and clips to
    // them.
    get contextElement() {
      return anchor() ?? undefined;
    },
  });
  return (
    <PopoverPrimitive.Root
      open
      onOpenChange={(open) => {
        if (!open) dismiss();
      }}
    >
      <PopoverPrimitive.Anchor virtualRef={virtual} />
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          key={notice.id}
          side="bottom"
          align="start"
          sideOffset={6}
          alignOffset={-12}
          collisionPadding={8}
          hideWhenDetached
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
          className="data-[state=open]:data-[side=bottom]:slide-in-from-top-2 data-[state=open]:data-[side=top]:slide-in-from-bottom-2 z-50 outline-none"
        >
          <NoticeCard notice={notice} />
          <PopoverPrimitive.Arrow
            width={14}
            height={7}
            className="fill-panel drop-shadow-[0_1px_0_var(--hg-status-info)]"
          />
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

type NoticeCardProps = { notice: Notice };

// The notice itself: a card that slides in with the full text, Undo (the
// step it follows: Back) and a close button, a bar along its foot counting
// its time down; the pointer over it holds it.
function NoticeCard({ notice }: NoticeCardProps) {
  const router = useRouter();
  const { held, dismiss, hold } = use(NoticeContext);
  return (
    <div
      onPointerEnter={() => hold(true)}
      onPointerLeave={() => hold(false)}
      className="border-status-info/40 bg-panel animate-in fade-in-0 slide-in-from-top-2 relative flex items-start gap-3 overflow-hidden rounded-[10px] border py-2.5 pr-2 pl-3 text-[13px] shadow-[var(--hg-shadow)] duration-200"
    >
      <span
        aria-hidden
        className="bg-status-info-bg text-status-info flex size-7 shrink-0 items-center justify-center rounded-full"
      >
        <Info className="size-4" />
      </span>
      <span className="flex min-w-0 flex-col gap-0.5 leading-snug">
        <span className="text-fg font-medium">{notice.text}</span>
        {notice.detail !== null && (
          <span className="text-fg-muted max-w-[340px] text-[12px]">
            {notice.detail}
          </span>
        )}
      </span>
      <button
        type="button"
        aria-label={`Undo: ${notice.text}`}
        onClick={() => router.history.back()}
        className="border-border-strong text-fg hover:bg-state-hover focus-visible:ring-ring ml-1 flex shrink-0 items-center gap-1.5 self-center rounded-[6px] border px-2.5 py-1 text-[12.5px] font-medium outline-none focus-visible:ring-2"
      >
        <Undo2 aria-hidden className="size-3.5" />
        Undo
      </button>
      <button
        type="button"
        aria-label="Dismiss"
        title="Dismiss"
        onClick={dismiss}
        className={ghostIconTriggerClassName}
      >
        <X aria-hidden className="size-3.5" />
      </button>
      {/* The time left; restarts when the pointer leaves. */}
      <span
        key={`${notice.id}-${held ? "held" : "running"}`}
        aria-hidden
        className={twMerge(
          "bg-status-info absolute inset-x-0 bottom-0 h-0.5 origin-left",
          !held && "animate-notice-countdown",
        )}
      />
    </div>
  );
}

"use client";

/**
 * The look of page review (lib/page-verdict.ts) in the lightbox: the verdict
 * above the page, the three verdict buttons under it (with their keys on a
 * desktop, ordered for a right thumb on touch), and the small marks in the
 * thumbnail strip. Presentational, no server imports, so
 * Storybook can render every state (page-review-controls.stories.tsx); the
 * lightbox owns the keys and the writes.
 */
import type { ReactNode } from "react";
import { Flex, Text } from "@radix-ui/themes";
import { ScannerIcon } from "@/app/notesett/[id]/_components/rescan-control";
import type { PageVerdict, VerdictKey } from "@/lib/page-verdict";
import { NAME_MARK_SIZE } from "@/app/_components/page-edge-model";

/** Colour and words for each review verdict (lib/page-verdict.ts), shared by
 *  the carousel marks, the banner and the buttons. */
export const VERDICT_LOOK: Record<
  PageVerdict,
  { color: string; banner: string; toast: string; mark: string }
> = {
  approved: { color: "var(--green-9)", banner: "Godkjent", toast: "Godkjent", mark: "✓" },
  rescan: { color: "var(--orange-9)", banner: "Trenger ny skann", toast: "Trenger ny skann", mark: "!" },
  ignored: { color: "var(--gray-8)", banner: "Ignorert, tas ikke med", toast: "Ignorert", mark: "–" },
};

/** A round mark in the thumb's corner: ✓ approved, ! rescan, – ignored. */
export function ThumbVerdictMark({ verdict }: { verdict: PageVerdict | null }) {
  if (!verdict) return null;
  return (
    <span
      aria-hidden="true"
      style={{
        position: "absolute",
        right: 3,
        bottom: 3,
        width: 16,
        height: 16,
        borderRadius: "50%",
        background: VERDICT_LOOK[verdict].color,
        color: "white",
        fontSize: 11,
        fontWeight: 700,
        lineHeight: "16px",
        textAlign: "center",
        boxShadow: "0 1px 2px rgba(0,0,0,0.5)",
      }}
    >
      {VERDICT_LOOK[verdict].mark}
    </span>
  );
}

/**
 * The arrowhead that points at the name the page prints for its part, from the
 * margin beside the page (lib/printed-name.ts finds the name,
 * `nameMarkPlace` the spot). Dark like the lightbox around the page, with a
 * light rim, so it reads as the viewer's own mark and not as print, on the
 * margin and on paper alike.
 */
export function PrintedNameMarker({ side }: { side: "left" | "right" }) {
  return (
    <svg
      data-printed-name-mark={side}
      width={NAME_MARK_SIZE.width}
      height={NAME_MARK_SIZE.height}
      viewBox="0 0 11 15"
      aria-hidden="true"
      style={{
        display: "block",
        // On the right of the page it points left, at the name.
        transform: side === "right" ? "scaleX(-1)" : undefined,
        filter: "drop-shadow(0 1px 1px rgba(0, 0, 0, 0.3))",
      }}
    >
      <path
        d="M1.2 1.4 9.8 7.5 1.2 13.6Z"
        fill="rgb(32, 22, 14)"
        stroke="rgba(255, 240, 220, 0.95)"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** A key as a small chip: the shortcut printed on the button it presses. */
export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd
      style={{
        display: "inline-block",
        minWidth: 18,
        padding: "1px 5px",
        borderRadius: 4,
        border: "1px solid rgba(255, 255, 255, 0.45)",
        borderBottomWidth: 2,
        background: "rgba(255, 255, 255, 0.12)",
        fontFamily: "var(--code-font-family, monospace)",
        fontSize: 11,
        lineHeight: "15px",
        textAlign: "center",
        color: "white",
      }}
    >
      {children}
    </kbd>
  );
}

/** One of the three review verdicts under the page, with its key. Filled in
 *  the verdict's colour while it is the page's verdict. */
function VerdictButton({
  children,
  shortcut,
  color,
  active,
  title,
  onClick,
}: {
  children: ReactNode;
  shortcut: string;
  color: string;
  active: boolean;
  title?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-pressed={active}
      aria-keyshortcuts={shortcut}
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        gap: 8,
        background: active ? color : "rgba(0, 0, 0, 0.55)",
        backdropFilter: "blur(8px)",
        WebkitBackdropFilter: "blur(8px)",
        color: "white",
        border: `1px solid ${active ? color : "rgba(255, 255, 255, 0.25)"}`,
        borderRadius: "var(--radius-2)",
        padding: "7px 12px",
        fontSize: 13,
        fontWeight: active ? 600 : 400,
        cursor: "pointer",
        whiteSpace: "nowrap",
      }}
    >
      {children}
      <Kbd>{shortcut}</Kbd>
    </button>
  );
}

/** The soft surface of a touch button that is not filled. Also used by the
 *  lightbox's menu button, so the row reads as one set. */
export const THUMB_SURFACE = "rgba(255, 240, 220, 0.08)";

function CheckIcon({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M3 8.6 6.3 11.8 13 4.8"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** An eye struck through: the page is left out of the set. */
function EyeOffIcon({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M1.8 8S4.1 3.8 8 3.8 14.2 8 14.2 8 11.9 12.2 8 12.2 1.8 8 1.8 8Z"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
      <circle cx="8" cy="8" r="1.9" stroke="currentColor" strokeWidth="1.3" />
      <path d="M2.8 2.8 13.2 13.2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

/**
 * A verdict button sized for a thumb, with no key printed on it. A secondary
 * one is a soft surface with its icon over its word, the icon tinted with what
 * it does, and fills in the verdict's colour while it is the page's verdict.
 * The primary one (Godkjenn) is always solid, with a ring while the page is
 * approved, and fades to a green tint while the page has another verdict.
 */
function ThumbVerdictButton({
  children,
  icon,
  iconColor,
  color,
  active,
  primary,
  otherVerdict,
  stacked,
  grow,
  shortcut,
  title,
  onClick,
}: {
  children: ReactNode;
  icon: ReactNode;
  /** The icon's tint while the button is not filled. */
  iconColor?: string;
  color: string;
  active: boolean;
  primary?: boolean;
  /** The page has a verdict, and it is not this one. */
  otherVerdict?: boolean;
  /** In a column beside the page: icon beside the word, lower. */
  stacked: boolean;
  /** Share of the row. */
  grow: number;
  shortcut: string;
  title?: string;
  onClick: () => void;
}) {
  const faded = primary && otherVerdict;
  const filled = primary ? !faded : active;
  return (
    <button
      type="button"
      className="review-thumb-btn"
      onClick={onClick}
      title={title}
      aria-pressed={active}
      aria-keyshortcuts={shortcut}
      style={{
        display: "flex",
        flexDirection: primary || stacked ? "row" : "column",
        alignItems: "center",
        justifyContent: "center",
        gap: primary || stacked ? 8 : 3,
        flex: stacked ? "0 0 auto" : `${grow} 1 0`,
        minWidth: 0,
        minHeight: stacked ? 44 : 52,
        padding: stacked ? "0 14px" : "0 6px",
        border: "none",
        borderRadius: 16,
        background: faded ? "var(--green-a4)" : filled ? color : THUMB_SURFACE,
        color: faded ? "var(--green-11)" : "white",
        // The approved ring is a shadow, so the focus outline still shows on it.
        boxShadow: primary && active ? `0 0 0 3px rgb(22, 15, 9), 0 0 0 5px ${color}` : undefined,
        fontSize: primary ? 17 : stacked ? 15 : 13,
        fontWeight: primary ? 600 : 500,
        lineHeight: 1.15,
        whiteSpace: "nowrap",
        cursor: "pointer",
        touchAction: "manipulation",
        WebkitTapHighlightColor: "transparent",
      }}
    >
      <span style={{ display: "inline-flex", color: filled || faded ? "inherit" : iconColor }}>{icon}</span>
      {children}
    </button>
  );
}

/**
 * "Velg stemme" on a page that has no voice, right above the verdicts: it
 * opens the list of voices beside the page (and closes it again). Light on
 * the dark lightbox, so it reads as the next thing to do and as none of the
 * three verdicts. On touch it is as wide as the row of thumb buttons under it.
 */
export function VoicePromptButton({
  onClick,
  touch,
  pressed = false,
}: {
  onClick: () => void;
  /** As `PageReviewBar`: big for a thumb, in a row or stacked beside the page. */
  touch?: "row" | "stacked";
  /** The voice list is open. */
  pressed?: boolean;
}) {
  return (
    <button
      type="button"
      className={touch ? "review-thumb-btn" : undefined}
      onClick={onClick}
      aria-pressed={pressed}
      title="Siden har ingen stemme"
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        gap: 8,
        flexShrink: 0,
        width: touch === "row" ? "100%" : undefined,
        minHeight: touch ? 44 : undefined,
        padding: touch ? "0 14px" : "7px 16px",
        border: "none",
        borderRadius: touch ? 16 : "var(--radius-2)",
        background: "rgba(255, 240, 220, 0.92)",
        color: "rgb(32, 22, 14)",
        // A ring while the list is open, a shadow so the focus outline still shows.
        boxShadow: pressed ? "0 0 0 3px rgb(22, 15, 9), 0 0 0 5px rgba(255, 240, 220, 0.92)" : undefined,
        fontSize: touch ? 15 : 13,
        fontWeight: 600,
        whiteSpace: "nowrap",
        cursor: "pointer",
        touchAction: "manipulation",
        WebkitTapHighlightColor: "transparent",
      }}
    >
      Velg stemme
    </button>
  );
}

/** The page's verdict in words above the image, or "Ikke vurdert". On a big
 *  screen it ends at the frame's top right corner, the same spot on every
 *  page, so the reviewer always knows where to look for it. Keyed on the
 *  verdict by the caller, so it pops each time one is given. */
export function VerdictBanner({ verdict }: { verdict: PageVerdict | null }) {
  const look = verdict ? VERDICT_LOOK[verdict] : null;
  return (
    <div
      role="status"
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        flexShrink: 0,
        padding: "4px 14px",
        borderRadius: 999,
        fontSize: 14,
        fontWeight: 600,
        whiteSpace: "nowrap",
        color: look ? "white" : "rgba(255, 240, 220, 0.7)",
        background: look ? look.color : "transparent",
        border: look ? "none" : "1px dashed rgba(255, 240, 220, 0.35)",
        boxShadow: look ? "0 2px 8px rgba(0,0,0,0.4)" : "none",
        animation: verdict ? "verdict-pop 260ms ease-out" : undefined,
      }}
    >
      {verdict === "approved" && <span aria-hidden="true">✓</span>}
      {verdict === "rescan" && <ScannerIcon size={14} />}
      {look ? look.banner : "Ikke vurdert"}
    </div>
  );
}

/** How long the pill stays. Matches the review-done-toast animation in
 *  globals.css. */
export const REVIEW_DONE_TOAST_MS = 2600;

/**
 * "Alle sider er vurdert", in a pill in the top left corner for a moment: the
 * verdict just given was the last one missing. The verdict itself needs no
 * pill, since the page stays on screen with its banner and its frame; this
 * says the one thing the page cannot. It sits in the dark header, opposite
 * "Lukk", so it never covers the page, or the voice's name above it. On touch
 * the name is in the header too: there the pill goes under the header
 * (`underHeader`), and on a phone on its side it covers the name for a
 * moment. Keyed per verdict by the caller, so each one plays from the start;
 * `onDone` fires when it has faded.
 */
export function ReviewDoneToast({
  onDone,
  underHeader,
}: {
  onDone?: () => void;
  /** Touch layout: the voice's name sits top left there, so the pill goes in
   *  the middle, under the header. */
  underHeader?: boolean;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      onAnimationEnd={onDone}
      style={{
        position: "fixed",
        ...(underHeader
          ? { top: 52, left: 8, right: 8, width: "fit-content", marginInline: "auto" }
          : { top: "var(--space-4)", left: "var(--space-4)" }),
        zIndex: 1001,
        pointerEvents: "none",
        display: "inline-flex",
        alignItems: "center",
        gap: 8,
        // Leaves the "Lukk" button (80 px slot) free on a narrow window.
        boxSizing: "border-box",
        maxWidth: underHeader
          ? "calc(100vw - 16px)"
          : "calc(100vw - 2 * var(--space-4) - 80px - var(--space-3))",
        padding: underHeader ? "6px 14px" : "10px 18px",
        borderRadius: 999,
        background: VERDICT_LOOK.approved.color,
        color: "white",
        fontSize: 15,
        fontWeight: 600,
        whiteSpace: "nowrap",
        boxShadow: "0 6px 20px rgba(0, 0, 0, 0.55)",
        animation: `review-done-toast ${REVIEW_DONE_TOAST_MS}ms ease-out forwards`,
      }}
    >
      <span aria-hidden="true">✓</span>
      Alle sider er vurdert
    </div>
  );
}

interface PageReviewBarProps {
  verdict: PageVerdict | null;
  /** Approve and rescan exist only in a set; the staging area only ignores. */
  inSet: boolean;
  /** False on an older version: Enter then also makes it the one used. */
  isPreferred: boolean;
  /** The last write that failed. */
  error: string | null;
  onKey: (key: VerdictKey) => void;
  /** "Flere handlinger": a slot, since its items call server actions. */
  menu: ReactNode;
  /** Big buttons in one row for a right thumb, no key hints. `stacked` puts
   *  them under each other, for a phone on its side. */
  touch?: "row" | "stacked";
  /** The host passes a tick (the staging area): the key line names X. */
  selectable?: boolean;
}

function approveTitle(verdict: PageVerdict | null, isPreferred: boolean): string {
  if (verdict === "approved") return "Trykk igjen for å fjerne godkjenningen";
  return isPreferred ? "Siden er god" : "Bruk denne versjonen, og godkjenn den";
}

function rescanTitle(isPreferred: boolean): string {
  return isPreferred ? "Siden må skannes på nytt" : "Siden må skannes på nytt, uansett hvilken versjon";
}

/** Under the page: the verdict buttons, the menu, and on a desktop a line
 *  naming every key. */
export function PageReviewBar(props: PageReviewBarProps) {
  const { error, touch } = props;
  return (
    <>
      {touch ? <TouchReviewRow {...props} stacked={touch === "stacked"} /> : <DesktopReviewRow {...props} />}
      {error && (
        <Text size="1" color="red">
          {error}
        </Text>
      )}
      {!touch && (
        <Text size="1" style={{ color: "rgba(255, 240, 220, 0.6)", textAlign: "center" }}>
          ← → eller A D bla mellom sider
          {props.inSet ? " · Enter godkjenn · N ny skann" : ""} · I ignorer
          {props.selectable ? " · Mellomrom velg" : ""}
        </Text>
      )}
    </>
  );
}

/** Godkjenn [Enter], Trenger ny skann [N], Ignorer side [I], then the menu. */
function DesktopReviewRow({ verdict, inSet, isPreferred, onKey, menu }: PageReviewBarProps) {
  return (
    <Flex gap="2" wrap="wrap" justify="center" align="center">
      {inSet && (
        <VerdictButton
          shortcut="Enter"
          color={VERDICT_LOOK.approved.color}
          active={verdict === "approved"}
          title={approveTitle(verdict, isPreferred)}
          onClick={() => onKey("approve")}
        >
          {verdict === "approved" ? "✓ Godkjent" : "Godkjenn"}
        </VerdictButton>
      )}
      {inSet && (
        <VerdictButton
          shortcut="N"
          color={VERDICT_LOOK.rescan.color}
          active={verdict === "rescan"}
          title={rescanTitle(isPreferred)}
          onClick={() => onKey("rescan")}
        >
          {verdict === "rescan" ? "✓ Trenger ny skann" : "Trenger ny skann"}
        </VerdictButton>
      )}
      <VerdictButton
        shortcut="I"
        color={VERDICT_LOOK.ignored.color}
        active={verdict === "ignored"}
        onClick={() => onKey("ignore")}
      >
        {verdict === "ignored" ? "✓ Ignorert" : "Ignorer side"}
      </VerdictButton>
      {menu}
    </Flex>
  );
}

/**
 * The touch row, ordered for a right thumb: the menu far left, then Ignorer and
 * Ny skann, and Godkjenn, the verdict given most, widest and last, where the
 * thumb rests. `stacked` keeps the order top to bottom, so on a phone held
 * sideways Godkjenn is at the bottom, beside the page.
 */
function TouchReviewRow({
  verdict,
  inSet,
  isPreferred,
  onKey,
  menu,
  stacked,
}: PageReviewBarProps & { stacked: boolean }) {
  return (
    <Flex
      gap="2"
      direction={stacked ? "column" : "row"}
      align="stretch"
      style={{ width: "100%", maxWidth: stacked ? undefined : 640 }}
    >
      {menu}
      <ThumbVerdictButton
        icon={<EyeOffIcon size={20} />}
        iconColor="var(--gray-11)"
        color={VERDICT_LOOK.ignored.color}
        active={verdict === "ignored"}
        stacked={stacked}
        grow={1}
        shortcut="I"
        onClick={() => onKey("ignore")}
      >
        {verdict === "ignored" ? "Ignorert" : "Ignorer"}
      </ThumbVerdictButton>
      {inSet && (
        <ThumbVerdictButton
          icon={<ScannerIcon size={20} />}
          iconColor="var(--orange-11)"
          color={VERDICT_LOOK.rescan.color}
          active={verdict === "rescan"}
          stacked={stacked}
          grow={1}
          shortcut="N"
          title={rescanTitle(isPreferred)}
          onClick={() => onKey("rescan")}
        >
          Ny skann
        </ThumbVerdictButton>
      )}
      {inSet && (
        <ThumbVerdictButton
          icon={<CheckIcon size={22} />}
          color={VERDICT_LOOK.approved.color}
          active={verdict === "approved"}
          primary
          otherVerdict={verdict !== null && verdict !== "approved"}
          stacked={stacked}
          grow={1.8}
          shortcut="Enter"
          title={approveTitle(verdict, isPreferred)}
          onClick={() => onKey("approve")}
        >
          {verdict === "approved" ? "Godkjent" : "Godkjenn"}
        </ThumbVerdictButton>
      )}
    </Flex>
  );
}

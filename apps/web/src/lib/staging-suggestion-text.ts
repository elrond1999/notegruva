/**
 * The words for a suggestion that unsorted pages may belong to a note set
 * (lib/staging-suggestions.ts), shared by the staging area and the banner on
 * the set's page. Pure, so both sides of the app can use it.
 */
import type { SuggestionReason } from "@notegruva/core/pipeline"

export function pagesText(count: number): string {
  return count === 1 ? "1 side" : `${count} sider`
}

/** "samme katalognummer BDM00030 og samme tittel «Loch Lomond»", or "samme
 *  musikk" for a match by the notes on the page (lib/music-suggestions.ts). */
export function suggestionReasonText(reasons: SuggestionReason[]): string {
  const catalogs = reasons.flatMap((r) => (r.kind === "catalog" ? [r.catalog] : []))
  const orders = reasons.flatMap((r) => (r.kind === "order" ? [r.order] : []))
  const titles = reasons.flatMap((r) => (r.kind === "title" ? [`«${r.title}»`] : []))
  const credited = reasons.flatMap((r) => (r.kind === "credits-and-voice" ? [`«${r.title}»`] : []))
  const voices = reasons.flatMap((r) => (r.kind === "title-and-voice" ? [`«${r.title}»`] : []))
  return [
    catalogs.length > 0 ? `samme katalognummer ${catalogs.join(", ")}` : null,
    orders.length > 0 ? `samme ordrenummer ${orders.join(", ")}` : null,
    credited.length > 0 ? `tittel ${credited.join(", ")}, kreditering og stemme stemmer overens` : null,
    voices.length > 0 ? `samme tittel ${voices.join(", ")} og stemme` : null,
    titles.length > 0 ? `samme tittel ${titles.join(", ")}` : null,
    reasons.some((r) => r.kind === "music") ? "samme musikk" : null,
  ]
    .filter((part) => part !== null)
    .join(" og ")
}

/** The banner's heading on the set's page. */
export function suggestionBannerTitle(count: number): string {
  return count === 1 ? "1 usortert side kan høre til her" : `${count} usorterte sider kan høre til her`
}

/** Where the staging area shows its suggestions, for "Se sidene". */
export const SUGGESTIONS_ANCHOR = "forslag"

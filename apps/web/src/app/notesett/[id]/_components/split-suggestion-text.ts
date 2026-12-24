/** The words of the split banner (split-suggestion-banner.tsx). */
import type { Edition } from "@/lib/editions"

export interface SuggestedPieceView {
  /** The title the piece's pages print, or "" when none was read. */
  title: string
  pageCount: number
  /** Set when the pieces are editions of one song. */
  edition?: Edition
}

const EDITION_NAMES: Record<Edition, string> = {
  ordinary: "vanlige stemmer",
  flex: "stemmer med nummer, som «Part 1 in Bb»",
  third: "sider som kan være en utgave til",
}

function pieceLabel(piece: SuggestedPieceView): string {
  const pages = piece.pageCount === 1 ? "1 side" : `${piece.pageCount} sider`
  if (piece.edition) return `${EDITION_NAMES[piece.edition]} (${pages})`
  return piece.title ? `«${piece.title}» (${pages})` : `uten lesbar tittel (${pages})`
}

/** What the set seems to hold, and what "Del opp" does about it. */
export function splitSuggestionText(pieces: SuggestedPieceView[]): { heading: string; body: string } {
  const labels = pieces.map(pieceLabel).join(", ")
  if (pieces.some((piece) => piece.edition)) {
    return {
      heading: `Dette settet ser ut til å inneholde ${pieces.length} utgaver av samme stykke`,
      body: `${labels.charAt(0).toUpperCase()}${labels.slice(1)}. De vanlige stemmene beholder dette notesettet, resten får egne notesett, og alle analyseres på nytt.`,
    }
  }
  return {
    heading: `Dette settet ser ut til å inneholde ${pieces.length} stykker`,
    body: `${labels}. Det største stykket beholder dette notesettet, de andre blir nye notesett, og alle analyseres på nytt.`,
  }
}

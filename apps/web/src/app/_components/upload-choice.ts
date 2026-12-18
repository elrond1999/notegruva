import type { SyncPages } from "./external-sync";

/** "Alle sidene" is each page once, not every scan of it: the upload sends the
 *  version the set uses and leaves older versions in Notegruva. */
const ONE_VERSION_NOTE =
  "Hver side lastes opp én gang, i versjonen notesettet bruker. Eldre versjoner av en side blir værende i Notegruva.";

const UNCHECKED_WARNING =
  "Sider ingen har sett over kan ha feil stemme eller mangle. Det er lettere å rette dem i Notegruva før opplastingen enn i Styreportalen etterpå.";

/** Asked before "Last opp alle stemmer" (the menu) starts. */
export const UPLOAD_ALL_CONFIRM =
  "Laste opp alle stemmene med alle sidene, også de som ikke er godkjent?\n\n" +
  `${ONE_VERSION_NOTE}\n\n${UNCHECKED_WARNING}`;

/** Asked when the main button is pressed on a set where no page is approved:
 *  there is nothing approved to send, so it offers the whole set. */
export const UPLOAD_UNAPPROVED_CONFIRM =
  "Ingen sider er godkjent ennå. Laste opp alle stemmene med alle sidene?\n\n" +
  `${ONE_VERSION_NOTE}\n\n${UNCHECKED_WARNING}`;

/** What the main button sends, and the question asked first (null: none).
 *  It sends each voice with its approved pages; with no approved page it
 *  offers every page instead of sending nothing. */
export function mainUploadChoice(noneApproved: boolean): { pages: SyncPages; confirm: string | null } {
  return noneApproved
    ? { pages: "all", confirm: UPLOAD_UNAPPROVED_CONFIRM }
    : { pages: "approved", confirm: null };
}

/**
 * Where the staging area (*Usorterte sider*) lives: the first and default tab
 * on the files page.
 * Pure, so server actions and client components can both import it.
 */
export const STAGING_HREF = "/filer?fane=usorterte"

/** The *Innleveringer* tab, the file-by-file list of what came in. `/filer`
 *  alone opens *Usorterte sider*, the first tab. */
export const FILES_HREF = "/filer?fane=innleveringer"

import { permanentRedirect } from "next/navigation"
import { STAGING_HREF } from "@/lib/staging-href"

/**
 * The staging area used to have its own page here; it is now the
 * *Usorterte sider* tab on the files page. Old links and bookmarks land
 * there.
 */
export default function OldStagingPage(): never {
  permanentRedirect(STAGING_HREF)
}

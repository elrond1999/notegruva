import Link from "next/link"
import { Button } from "@radix-ui/themes"
import { FILES_HREF } from "@/lib/staging-href"

/**
 * The home page's primary call to action: "Last opp filer" takes the director
 * to the files view (its *Innleveringer* tab), where the file picker lives and every upload
 * shows up file by file. The home page itself stays a drop zone, so dragging
 * files onto it still uploads at once. See docs/use-cases.md, *Workflow* → *1*.
 */
export function UploadFilesLink({
  size = "3",
  variant = "solid",
}: {
  size?: "2" | "3"
  variant?: "solid" | "soft"
}) {
  return (
    <Button asChild size={size} variant={variant}>
      <Link href={FILES_HREF}>Last opp filer</Link>
    </Button>
  )
}

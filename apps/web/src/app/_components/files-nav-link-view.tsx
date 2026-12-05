import type { AnchorHTMLAttributes, ComponentType } from "react"
import { Badge, Button } from "@radix-ui/themes"

type LinkLike = ComponentType<AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }>

const PlainLink: LinkLike = (props) => <a {...props} />

/**
 * "Filer" in the top bar. While pages wait in the staging area (the
 * *Usorterte sider* tab on the files page) it carries their number in an
 * amber badge, so they are not forgotten. The host passes Next's `Link`;
 * stories use a plain anchor.
 */
export function FilesNavLinkView({ unsorted, LinkComponent: Link = PlainLink }: {
  unsorted: number
  LinkComponent?: LinkLike
}) {
  return (
    <Button asChild size="1" variant="soft" color="gray">
      <Link
        href="/filer"
        aria-label={unsorted > 0 ? `Filer, ${unsorted} ${unsorted === 1 ? "usortert side" : "usorterte sider"}` : "Filer"}
        title={unsorted > 0 ? `${unsorted} ${unsorted === 1 ? "side venter" : "sider venter"} på å bli plassert` : undefined}
      >
        Filer
        {unsorted > 0 && (
          <Badge size="1" color="amber" variant="solid" radius="full">
            {unsorted}
          </Badge>
        )}
      </Link>
    </Button>
  )
}

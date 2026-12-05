import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { Button, Flex } from "@radix-ui/themes"
import { StatusLine } from "./status-line"

export default { title: "Status Line" } satisfies Meta

const approve = (
  <Button size="2" variant="soft" color="green">
    Godkjenn
  </Button>
)
const unapprove = (
  <Button size="2" variant="ghost" color="gray">
    Fjern godkjenning
  </Button>
)

export const Processing: StoryFn = () => <StatusLine status="processing" detail={null} approval={null} />

export const MissingVoices: StoryFn = () => (
  <StatusLine status="missing_voices" detail="mangler Tuba, Horn 2" approval={null} actions={approve} />
)

export const ShortVoices: StoryFn = () => (
  <StatusLine status="missing_voices" detail="2 stemmer kan mangle sider" approval={null} actions={approve} />
)

export const Complete: StoryFn = () => (
  <StatusLine status="voices_complete" detail="14 av 14 stemmer" approval={null} actions={approve} />
)

/** Ready, but five pages got no voice: a warning beside the status, and
 *  approving still works. */
export const UnplacedPages: StoryFn = () => (
  <StatusLine
    status="voices_complete"
    detail="22 av 22 stemmer"
    warning="5 sider uten stemme"
    approval={null}
    actions={approve}
  />
)

/** The warning next to the rescan note and a sign-off. */
export const UnplacedPagesApproved: StoryFn = () => (
  <StatusLine
    status="approved"
    detail={null}
    warning="1 side uten stemme"
    rescan={["Horn 2"]}
    approval={{ approvedAt: "2026-10-16T12:02:00Z", approvedBy: "dirigent@korps.no" }}
    actions={unapprove}
  />
)

export const NoOverview: StoryFn = () => (
  <StatusLine
    status="voices_complete"
    detail={null}
    approval={null}
    actions={approve}
  />
)

export const Approved: StoryFn = () => (
  <StatusLine
    status="approved"
    detail={null}
    approval={{ approvedAt: "2026-10-16T12:02:00Z", approvedBy: "dirigent@korps.no" }}
    actions={unapprove}
  />
)

export const SyncFailed: StoryFn = () => (
  <StatusLine
    status="approved"
    detail="forrige opplasting feilet"
    approval={{ approvedAt: "2026-10-16T12:02:00Z", approvedBy: null }}
    actions={unapprove}
  />
)

const published = {
  url: "https://drift.styreportalen.no/notearchive/noteset/abc",
  at: "2026-10-27T14:19:34Z",
}

export const Synced: StoryFn = () => (
  <StatusLine
    status="synced"
    detail={null}
    approval={{ approvedAt: "2026-10-16T12:02:00Z", approvedBy: "dirigent@korps.no" }}
    published={published}
  />
)

/** Published once, then new pages arrived and someone approved them again. */
export const ChangedSincePublished: StoryFn = () => (
  <StatusLine
    status="approved"
    detail={null}
    approval={{ approvedAt: "2026-10-27T15:02:00Z", approvedBy: "dirigent@korps.no" }}
    published={published}
    actions={unapprove}
  />
)

/** Every stage stacked, to check the badges read as one family. */
export const InContext: StoryFn = () => (
  <Flex direction="column" gap="3">
    <StatusLine status="collecting" detail={null} approval={null} />
    <StatusLine status="processing" detail={null} approval={null} />
    <StatusLine status="failed" detail={null} approval={null} />
    <StatusLine status="missing_voices" detail="mangler Tuba" approval={null} actions={approve} />
    <StatusLine status="voices_complete" detail="14 av 14 stemmer" approval={null} actions={approve} />
    <StatusLine
      status="approved"
      detail={null}
      approval={{ approvedAt: "2026-10-16T12:02:00Z", approvedBy: "dirigent@korps.no" }}
      actions={unapprove}
    />
    <StatusLine status="syncing" detail={null} approval={null} />
    <StatusLine
      status="synced"
      detail={null}
      approval={{ approvedAt: "2026-10-16T12:02:00Z", approvedBy: "dirigent@korps.no" }}
      published={published}
    />
  </Flex>
)

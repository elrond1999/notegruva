"use client"

import { UsersManagement, WorkOsWidgets } from "@workos-inc/widgets"
import "@workos-inc/widgets/styles.css"
import { getMembersWidgetToken } from "../actions"

/**
 * WorkOS's own members table (invite, remove, change role), embedded with our
 * Radix theme so it reads as part of the app. It talks to WorkOS directly from
 * the browser, authorised by a director-only token from a server action.
 *
 * The widget's text is English only: WorkOS has not published the package its
 * translations need. Switch it to Norwegian as soon as the SDK supports that
 * (see `.claude/skills/workos-docs/widgets.md`).
 */
export function MembersWidget() {
  return (
    <WorkOsWidgets
      theme={{ accentColor: "bronze", grayColor: "sand", radius: "small", panelBackground: "translucent" }}
    >
      <UsersManagement authToken={getMembersWidgetToken} />
    </WorkOsWidgets>
  )
}

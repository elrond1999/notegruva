# Delta: background-saves

## docs/use-cases.md

### Added: after the paragraph that starts "When an action means more work for the system"

Added:

A small change on a set (a verdict, a page's voice, a page moved or ignored, a rescan mark, the cover, a page's category, a voice removed or its pages moved to another voice) shows on the page the moment the director makes it, and is saved behind it. A new voice, or pages taken from an unsorted suggestion, show as soon as they are saved, without holding up anything else. Renaming a voice still waits for its check, since the check can come back with a question. While anything is still being saved, a quiet **Lagrer …** with a spinner shows in the set's header; nothing waits for it. If a save fails, the page goes back to how it was before that change and says what did not get saved. The director can open another page or another set while saves are on their way; only closing the tab asks first.

## docs/spec/processing-pipeline.md

### Changed: *Fast requests on the web machine*, the bullet on `revalidatePath`

Was: An action a member fires many times a minute (a page's verdict from Enter in the lightbox) does not call `revalidatePath`.

Becomes: No action for a small change on the set's page calls `revalidatePath`, for any path: a verdict (an ignore included), a page's voice, a voice made, renamed, merged or removed, a rescan mark, a page moved, a split, a suggestion taken or dismissed, a duplicate unlinked, a page's category, the cover, the title and credits. Any `revalidatePath` in an action, whatever path it names, makes Next.js render the page the action was called from into the response; the list pages are dynamic and read fresh on every visit, so revalidating them bought nothing.

### Added: a bullet after the `revalidatePath` bullet in *Fast requests on the web machine*

Added:

- The set's page sends these changes through one queue, `useBackgroundSaves` (`app/notesett/[id]/_components/use-background-saves.ts`, the pure model in `background-saves.ts`, the changes it shows in `set-view-patches.ts`). A caller gives it the change to show (a patch laid over the page's pages, cover and voice list until the next server render) and the server action; a failed save drops its patch, which is the undo. The queue counts what is on its way for the **Lagrer …** indicator in the header (`background-saves-indicator.tsx`), undoes a change whose action throws or returns an error and shows that error, and calls `router.refresh()` once when the last save is in. Next.js runs one tab's server actions one at a time, so the saves reach the server in the order the member made them. A save keeps running when the member navigates within the app, since the request lives in the tab; `beforeunload` asks before the tab closes or reloads while the queue is not empty. The lightbox's verdict handoff (`pending-verdicts.ts`) feeds the same queue, so verdicts saved on close count in the indicator too. Two cases still wait: a move that takes every page out of the set, which deletes it and leaves for the list, and renaming a voice, whose check against the set's other voices can come back with a question (it is still counted in the indicator). Where the page has no queue (the staging area's lightbox, Storybook), the same controls call their actions as before.

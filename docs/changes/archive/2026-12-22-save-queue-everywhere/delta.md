# Delta: save-queue-everywhere

## docs/use-cases.md

### Changed: *Guiding principle: never stop the work*, what waits

Was:

> Renaming a voice still waits for its check, since the check can come back with a question. While anything is still being saved, a quiet **Lagrer …** with a spinner shows in the set's header; nothing waits for it. If a save fails, the page goes back to how it was before that change and says what did not get saved. The director can open another page or another set while saves are on their way; only closing the tab asks first.

Becomes:

> Renaming a voice still waits for its check, since the check can come back with a question. The same holds in *Usorterte sider*: pages leave the list the moment they are placed, ignored or marked, and the next ones can be picked right away. **Sorter på nytt**, **Kjør OCR på nytt** and **Roter** there lock only their own pages, since their answer is what the director waits for. While anything is still being saved, a quiet **Lagrer …** with a spinner shows in the set's header, and in the top bar on other pages; nothing waits for it. A save that does not get through, because the network or the server is away for a moment, is tried again for up to two minutes, and the indicator says **Prøver igjen …**. If it still fails, or the server says no, the page goes back to how it was before that change and says what did not get saved. When the director has gone on to another page by then, the message names the set it is about and links to it. A step that builds on the changes, like a new analysis or an upload to the archive, starts when they are saved. The director can open another page or another set while saves are on their way; only closing the tab asks first.

## docs/spec/processing-pipeline.md

### Changed: *Fast requests on the web machine*, the actions with no `revalidatePath`

Was:

> No action for a small change on the set's page calls `revalidatePath`, for any path:

Becomes:

> No action for a small change on the set's page or in the staging area calls `revalidatePath`, for any path:

### Changed: *Fast requests on the web machine*, verdicts and version picks

Was:

> The client keeps such a change itself and refreshes the page once at the end (on the set's page, the queue of saves below does it when the last save is in). So that the set's page does not show the old verdicts until then, the lightbox hands the verdicts it shows to the set's page on close (`app/_components/pending-verdicts.ts`); the page shows them at once and drops each one when the server's copy agrees, when its save failed, or with the render that follows its save. A version picked in the lightbox ("Bruk denne", or Enter on an older version; `version-picks.ts`) follows the same rule: `swapDuplicatePrimary` saves it the moment it is picked and calls no `revalidatePath`, the lightbox shows the pick until a render has it, and when it closes the queue counts the picks as well as the verdicts, so its one refresh waits for both.

Becomes:

> The client keeps such a change itself and refreshes the page once at the end (the save queue below does it when the page's last save is in). A verdict given in the lightbox, and a version picked there ("Bruk denne", or Enter on an older version; `version-picks.ts`), is saved the moment it is made and calls no `revalidatePath`. The lightbox shows it itself, so the queue holds the change back from the page behind for as long as the lightbox is open (`hold`): the page takes them all, and its one refresh, when it closes.

### Changed: *Fast requests on the web machine*, the queue

Was:

> The set's page sends these changes through one queue, `useBackgroundSaves` (`app/notesett/[id]/_components/use-background-saves.ts`, the pure model in `background-saves.ts`, the changes it shows in `set-view-patches.ts`). A caller gives it the change to show (a patch laid over the page's pages, cover and voice list until the next server render) and the server action; a failed save drops its patch, which is the undo. The queue counts what is on its way for the **Lagrer …** indicator in the header (`background-saves-indicator.tsx`), undoes a change whose action throws or returns an error and shows that error, and calls `router.refresh()` once when the last save is in. Next.js runs one tab's server actions one at a time, so the saves reach the server in the order the member made them. A save keeps running when the member navigates within the app, since the request lives in the tab; `beforeunload` asks before the tab closes or reloads while the queue is not empty. The lightbox's verdict handoff (`pending-verdicts.ts`) feeds the same queue, so verdicts saved on close count in the indicator too. Two cases still wait: a move that takes every page out of the set, which deletes it and leaves for the list, and renaming a voice, whose check against the set's other voices can come back with a question (it is still counted in the indicator). Where the page has no queue (the staging area's lightbox, Storybook), the same controls call their actions as before.

Becomes:

> The browser sends these changes through one queue per tab, the save queue (`app/_components/save-queue.ts` is the pure model, `use-save-queue.ts` the tab's one queue and its hooks). It lives outside the pages, so a save goes on, and can say that it failed, after the member has left the page it was made on. A page joins with `useSaveView` under a key (`set:<id>`, `staging`) and gives each save the change to show (a patch laid over the page's data until a server render that started after the save; `set-view-patches.ts` and `filer/_components/staging-patches.ts` make them) and the server action. A failed save drops its patch, which is the undo. When the page's last save is in, the page calls `router.refresh()` once; a page nobody looks at is not refreshed, and its saved changes are kept for a render that lacks them. Saves run one at a time, in the order they were made. The **Lagrer …** indicator (`background-saves-indicator.tsx`) sits by the title on the set's page and in the top bar on every other page (`save-queue-host.tsx` in the root layout); `beforeunload` asks before the tab closes or reloads while the queue is not empty. Two cases still wait: a move that takes every page out of the set, which deletes it and leaves for the list, and renaming a voice, whose check against the set's other voices can come back with a question (it goes through the queue with `ask`). A step that reads what the changes stored (a new analysis, a merge, an upload to the archive, gathering pages by their text, deleting the set) runs outside the queue and starts when it is empty (`afterSaves`). An image edit is not in the queue: turning a page twice is not the same as turning it once. Where there is no queue (Storybook), the same controls call their actions as before.

### Added: *Fast requests on the web machine*, two bullets after the one on the queue

> - **A save that gets no answer is sent again** after 1, 2, 5, 10 and then every 15 s, for up to 2 minutes, and holds the ones behind it, so the order is kept. No answer means that the request failed in the browser, broke half way, or was answered by something other than the app (`lib/no-answer-error.ts`: Fly's proxy answers 502, 503 or 504 when no machine is up). An error the action returns or throws is a "no": the change is undone at once and never sent again. When a save is given up after two minutes, the ones behind it do not each wait two minutes more.
> - **Every action in the queue is safe to run twice**, because the first try may have been stored with only its answer lost, or may still be running. A verdict, a voice or a mark sets a value. A move (`lib/move-once.ts`) happens in one transaction, names what it makes with ids the browser picked (the new set, the new batch, the sets of a split), and when it is refused it looks whether its pages already are where it wanted them: then the first one did the work, and the answer is the same. There is no table of finished requests. `src/test/save-queue-actions.db.test.ts` sends each action twice, one after the other and at the same time. An action that is not safe to run twice does not go in the queue.

## docs/spec/batch-ingestion.md

### Changed: the staging area, placing pages

Was:

> A new set made this way counts toward the demo limit like a manual create.

Becomes:

> A new set made this way counts toward the demo limit like a manual create. The view saves these answers through the tab's save queue (see *Fast requests on the web machine*): the pages leave the list at once, and the link to a new set shows when the set is saved. The browser picks a new set's id, so a placement that is sent twice makes one set.

### Changed: the staging area, the open page after a placement

Was:

> moves it to the next page still listed when the placed pages leave after the refresh, or closes it when none is left.

Becomes:

> moves it to the next page still listed when the placed pages leave, or closes it when none is left.

### Changed: *Flytt til usorterte*, the batch id

Was:

> the batch row is written before the holder, so the holder is never a set for a moment.

Becomes:

> the batch row, the holder and the moved pages are written in one transaction, and the browser picks the batch's id, so a move that is sent twice makes one holder.

### Changed: *Del opp*, the new sets' ids

Was:

> On the page the other pieces leave at once and the split is saved in the background like a move; once it is in, the page shows a callout with a link per new set.

Becomes:

> All pieces move in one transaction, to sets whose ids the browser picked. On the page the other pieces leave at once and the split is saved in the background like a move; once it is in, the page shows a callout with a link per new set.

## docs/spec/architecture.md

### Added: *Offline cold-start splash*, after the paragraph on `ColdStartGuard`

> A save never raises the splash. While the save queue has something on its way (`docs/spec/processing-pipeline.md`, *Fast requests on the web machine*), `ColdStartGuard` leaves every server action alone (a request with Next's `next-action` header, `cold-start-rules.ts`): the queue sends the save again by itself, and the member goes on with the page in front of them. The splash is for opening a page, where there is nothing else to show.

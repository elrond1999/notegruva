# Tasks: user menu in the top bar

In order. Tick each task when it is done and checked. Name the test or the
validate skill that proves a task where there is one.

- [x] User icon SVG and the menu view, with stories (proof: `preview-ui` screenshots)
- [x] Sign-out as a server action; the menu wired in the top bar, with and without an org
- [x] Account line removed from *Innstillinger*; `AccountBar`, `AuthControls`, `OrgSwitcher` deleted
- [ ] The real app shows the icon and the menu (proof: `dev-env` smoke check). Not done: Claude in Chrome was not connected, so no signed-in check; the dev server compiled the layout with no errors

Always last:

- [x] Tests and typecheck pass (the web app has no lint script)
- [x] `delta.md` is applied to `docs/use-cases.md` and `docs/spec/`
- [x] Folder moved to `docs/changes/archive/<YYYY-MM-DD>-<name>/`, status `done`

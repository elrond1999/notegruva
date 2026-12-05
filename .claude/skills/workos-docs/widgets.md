# WorkOS Widgets

Checked 2026-10-16 against `@workos-inc/widgets@1.20.1` (we install 1.20.0: pnpm's minimum release age blocks brand-new versions, don't bypass it). Docs: https://workos.com/docs/widgets/quick-start, https://workos.com/docs/widgets/tokens, changelog in the npm package (`CHANGELOG.md`).

## What it is
Prebuilt React components that talk to WorkOS directly from the browser. Relevant one: `UsersManagement` (list, search, invite, remove, change role). Others in the package: `UserProfile`, `UserSessions`, `UserSecurity`, `OrganizationSwitcher`, `ApiKeys`, `DirectorySync`, admin-portal SSO/domain widgets.

## Setup
- Peer deps: `@radix-ui/themes ^3.3.0` (we already have it), `@tanstack/react-query ^5` (we do not).
- CSS: import Radix Themes CSS and `@workos-inc/widgets/styles.css` (files in `dist/css/`).
- Wrap in `<WorkOsWidgets>`; it owns the query client and theme.
- Token: server-side `workos.widgets.createToken({ userId, organizationId, scopes: ["widgets:users-table:manage"] })`. Expires after 1 hour. Pass as `authToken`.
- The user's role needs the permission matching the scope (`widgets:users-table:manage`). Older WorkOS accounts must add it to the `admin` role in the dashboard (Roles page).
- CORS: add each origin (prod + localhost) under the application's Sessions tab in the dashboard. Symptom when an origin is missing (as of 2026-10, `localhost:3000` is not listed): the members table stays on its grey skeleton forever and the Next dev overlay shows `Failed to fetch` from `members-widget.tsx`. Not a code bug.

## Theming (good fit)
`WorkOsWidgets` `theme` prop type is Radix `themePropDefs` (plus `fontFamily`). So it takes the same props as our root `<Theme>` in `apps/web/src/app/layout.tsx` (`accentColor="bronze" grayColor="sand" radius="small"`, appearance). Plain CSS overrides also work.

## Language (the gap)
- All strings are English `defaultMessage`s (about 360 message ids across the package).
- Changelog 1.8.0 says localization comes via `@workos-inc/i18n`, but that package is not on npm (404 on 2026-10-16).
- Without a provider, `useTranslation` falls back to `defaultMessage`. With one, it calls `formatMessage({ id, defaultMessage }, values)`.
- The package exports `internal_IntlContext`. Providing an object with `formatMessage` there would let us inject Norwegian, but it is marked internal and can break on any update.
- To list message ids: `npm pack @workos-inc/widgets` into a scratch dir, then grep `id: "` and `defaultMessage:` in `dist/esm`.


## How we use it
`UsersManagement` on `/innstillinger` (directors only), in `apps/web/src/app/innstillinger/_components/members-widget.tsx`. Token from the `getMembersWidgetToken` server action (`lib/auth.ts` → `createMembersWidgetToken`). We pass the action itself as `authToken`, so the widget refreshes expired tokens on its own. English is accepted for now; switching to Norwegian once WorkOS publishes translations is a tracked goal (`docs/use-cases.md`, Future considerations).

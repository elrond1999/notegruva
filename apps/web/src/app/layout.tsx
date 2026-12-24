import { Theme, Flex, Heading, IconButton, Text } from "@radix-ui/themes";
import { AuthKitProvider } from "@workos-inc/authkit-nextjs/components";
import { withAuth } from "@workos-inc/authkit-nextjs";
import type { Metadata } from "next";
import Link from "next/link";
import { Fraunces, Inter_Tight } from "next/font/google";
import { UserMenu } from "./_components/user-menu";
import { getApprovedOrganizationId, resolveOrgContext, isDirector } from "../lib/auth";
import { OrgPicker } from "./_components/org-picker";
import { InvitationList } from "./_components/invitation-list";
import { pendingInvitationsOrNone } from "../lib/invitations";
import { DemoOffer } from "./_components/demo-offer";
import { DEMO_NOTE_SET_LIMIT, SUPPORT_EMAIL } from "../lib/org-plan";
import { DevResetButton } from "./_components/dev-reset-button";
import { ActivityPill } from "./_components/activity-pill";
import { FilesNavLink } from "./_components/files-nav-link";
import { GearIcon } from "./_components/gear-icon";
import { countUnsortedPages } from "../lib/staging-area";
import { TopBarBrand } from "./_components/top-bar-brand";
import { HeaderStats } from "./_components/header-stats";
import { NO_HEADER_STATS } from "./_components/header-stats-model";
import { readHeaderStats } from "../lib/note-set-count";
import { ColdStartGuard } from "./_components/cold-start-guard";
import { SaveQueueHost } from "./_components/save-queue-host";
import { ScrollReset } from "./_components/scroll-reset";
import { ServiceWorkerRegister } from "./_components/service-worker-register";
import { ThemeProvider } from "./theme-provider";
import { splashStartupImages } from "@/lib/splash-screens";
import "./globals.css";

const sans = Inter_Tight({
  subsets: ["latin"],
  variable: "--font-sans",
  display: "swap",
});

const serif = Fraunces({
  subsets: ["latin"],
  variable: "--font-serif",
  display: "swap",
  axes: ["opsz"],
});

export const metadata: Metadata = {
  title: "Notegruva",
  description: "Digitaliser og synkroniser noteark til arkivet.",
  // Opened from the iOS home screen, the app runs without Safari's bars and
  // shows a splash image (the note on paper) while it starts, instead of a
  // blank screen. See lib/splash-screens.ts.
  appleWebApp: {
    capable: true,
    title: "Notegruva",
    statusBarStyle: "default",
    startupImage: splashStartupImages(),
  },
  // Next 16 writes only `mobile-web-app-capable` for `capable`. Older iOS
  // versions read only the apple-prefixed name, so write it too.
  other: { "apple-mobile-web-app-capable": "yes" },
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Auth is enforced everywhere (WorkOS must be configured to run the app).
  const { user } = await withAuth();
  const homeHref = user ? "/notesett" : "/";

  // Resolve which org the session is acting as. Every note set is org-scoped, so
  // the app only renders for an "ok" context; "select" shows a forced org picker
  // and "none" the invitation message or demo offer. The header (with sign-out)
  // renders in every signed-in state so users are never trapped.
  const orgCtx = user ? await resolveOrgContext() : null;
  // Read side by side: every page load waits for the slowest, not for the sum.
  const [director, unsorted, headerStats] =
    orgCtx?.status === "ok"
      ? await Promise.all([
          // Only directors may take a set out of the Styreportalen queue; members see it.
          isDirector(),
          countUnsortedPages(orgCtx.orgId),
          readHeaderStats(orgCtx.orgId),
        ])
      : [false, 0, NO_HEADER_STATS];
  // Before an org is chosen, invitations waiting for the person are listed
  // above the picker or the demo offer (UC-7b), so someone invited who signed
  // in without the email's link is not offered only a demo.
  const invitations = user && orgCtx && orgCtx.status !== "ok" ? await pendingInvitationsOrNone(user) : [];

  const tree = (
    <ThemeProvider>
      <Theme
        accentColor="bronze"
        grayColor="sand"
        radius="small"
        panelBackground="translucent"
      >
        <ScrollReset />
        <ServiceWorkerRegister />
        <ColdStartGuard />
        <div className="page-shell">
          <header className="top-bar">
            <Link href={homeHref} className="top-bar-brand">
              <TopBarBrand />
            </Link>
            {orgCtx?.status === "ok" && <HeaderStats initial={headerStats} />}
            {/* App chrome is for signed-in use; on the public landing (no
                session) only the brand shows. The org-scoped widgets render only
                once an org is active, so they don't fire org-scoped requests
                while the user is still picking (or has no org). With an org,
                the bar is short (owner, 2026-11-28): the activity pill while
                something runs, Filer, the cog for the org's settings and the
                user menu for the person's own (sign-out, the org switch). */}
            {user && (
              <Flex align="center" gap="3" style={{ marginLeft: "auto" }}>
                {orgCtx?.status === "ok" ? (
                  <>
                    <SaveQueueHost />
                    {/* Files arriving, sets being read and the Styreportalen
                        queue, in one place on every page. */}
                    <ActivityPill canCancel={director} />
                    {/* The unsorted pages are a tab on the files page, so
                        their count rides on "Filer". */}
                    <FilesNavLink initial={unsorted} />
                    <IconButton asChild size="1" variant="soft" color="gray">
                      <Link href="/innstillinger" aria-label="Innstillinger" title="Innstillinger">
                        <GearIcon />
                      </Link>
                    </IconButton>
                    <UserMenu currentOrgId={orgCtx.orgId} />
                    <DevResetButton />
                  </>
                ) : (
                  // No settings page without an org; the user menu still has
                  // sign-out, so nobody is trapped on the picker or demo offer.
                  <UserMenu currentOrgId={null} />
                )}
              </Flex>
            )}
          </header>
          <main className="main-content">
            {orgCtx && orgCtx.status !== "ok" && invitations.length > 0 && (
              <Flex direction="column" align="center" gap="3" pt="6">
                <Heading size="5">Du er invitert</Heading>
                <InvitationList invitations={invitations} />
              </Flex>
            )}
            {orgCtx?.status === "select" ? (
              <OrgPicker memberships={orgCtx.memberships} />
            ) : orgCtx?.status === "none" ? (
              getApprovedOrganizationId() ? (
                <Flex direction="column" gap="2" pt="8">
                  <Heading as="h1" size="5">Invitasjon kreves</Heading>
                  <Text as="p" color="gray">Be den som administrerer Notegruva om en invitasjon.</Text>
                </Flex>
              ) : (
                <DemoOffer limit={DEMO_NOTE_SET_LIMIT} supportEmail={SUPPORT_EMAIL} />
              )
            ) : (
              children
            )}
          </main>
        </div>
      </Theme>
    </ThemeProvider>
  );

  return (
    <html
      lang="no"
      suppressHydrationWarning
      className={`${sans.variable} ${serif.variable}`}
    >
      <body>
        <AuthKitProvider>{tree}</AuthKitProvider>
      </body>
    </html>
  );
}

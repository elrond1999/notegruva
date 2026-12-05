// The iOS splash images, shown while the home screen app starts instead of a
// blank screen. iOS only uses an image made for the exact screen size, so
// there is one per iPhone size here. layout.tsx links them, and
// .claude/skills/brand/build-splash.mjs draws them (it imports this file, so
// keep it free of imports). Run that script again after changing the list.

/** iPhone screens in CSS points, newest first. */
export const SPLASH_SCREENS = [
  { width: 440, height: 956, ratio: 3 },
  { width: 430, height: 932, ratio: 3 },
  { width: 428, height: 926, ratio: 3 },
  { width: 420, height: 912, ratio: 3 },
  { width: 414, height: 896, ratio: 3 },
  { width: 414, height: 896, ratio: 2 },
  { width: 414, height: 736, ratio: 3 },
  { width: 402, height: 874, ratio: 3 },
  { width: 393, height: 852, ratio: 3 },
  { width: 390, height: 844, ratio: 3 },
  { width: 375, height: 812, ratio: 3 },
  { width: 375, height: 667, ratio: 2 },
];

/** Bump after redrawing the images, so iOS fetches the new files. */
export const SPLASH_VERSION = "1";

export function splashFileName(screen: { width: number; height: number; ratio: number }): string {
  return `splash-${screen.width * screen.ratio}x${screen.height * screen.ratio}.png`;
}

/** The `startupImage` list for Next.js `metadata.appleWebApp`. */
export function splashStartupImages(): { url: string; media: string }[] {
  return SPLASH_SCREENS.map((screen) => ({
    url: `/splash/${splashFileName(screen)}?v=${SPLASH_VERSION}`,
    media:
      `(device-width: ${screen.width}px) and (device-height: ${screen.height}px)` +
      ` and (-webkit-device-pixel-ratio: ${screen.ratio}) and (orientation: portrait)`,
  }));
}

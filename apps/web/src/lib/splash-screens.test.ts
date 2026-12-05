import { describe, expect, it } from "vitest";
import { SPLASH_SCREENS, splashFileName, splashStartupImages } from "./splash-screens";

describe("splashStartupImages", () => {
  it("links one image per screen, named by its pixel size", () => {
    const images = splashStartupImages();
    expect(images).toHaveLength(SPLASH_SCREENS.length);
    expect(images[0]).toEqual({
      url: "/splash/splash-1320x2868.png?v=1",
      media:
        "(device-width: 440px) and (device-height: 956px) and (-webkit-device-pixel-ratio: 3) and (orientation: portrait)",
    });
  });

  it("has no two screens that make the same file", () => {
    const names = SPLASH_SCREENS.map(splashFileName);
    expect(new Set(names).size).toBe(names.length);
  });
});

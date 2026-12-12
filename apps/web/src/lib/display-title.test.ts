import { expect, it } from "vitest"
import { displayTitle } from "./display-title"

it("keeps the version on the main title and separates the film", () => {
  expect(displayTitle("WONKA'S WELCOME SONG From CHARLIE AND THE CHOCOLATE FACTORY v4")).toEqual({
    main: "WONKA'S WELCOME SONG v4", subtitle: "From CHARLIE AND THE CHOCOLATE FACTORY",
  })
})

it.each(["Theme From Star Wars", "From Me to You", "Letters from Home", "Fra fjell til fjord"])("keeps %s intact", title => {
  expect(displayTitle(title)).toEqual({ main: title, subtitle: null })
})

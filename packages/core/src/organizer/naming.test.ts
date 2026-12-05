import { describe, it, expect } from "vitest"
import { SOLO_VOICE } from "@notegruva/parser"
import { buildTargetPath } from "./naming.js"

describe("buildTargetPath", () => {
  it("builds path with all fields", () => {
    const result = buildTargetPath("/lib", {
      title: "On Broadway",
      arranger: "Jerry Nowak",
      instrument: "trumpet",
      key: "Bb",
      voice: 2,
    })
    expect(result).toBe("/lib/on-broadway--arr-jerry-nowak/trumpet-bb-2.png")
  })

  it("names the solo voice 'solo'", () => {
    const result = buildTargetPath("/lib", {
      title: "On Broadway",
      arranger: "Jerry Nowak",
      instrument: "trumpet",
      key: "Bb",
      voice: SOLO_VOICE,
    })
    expect(result).toBe("/lib/on-broadway--arr-jerry-nowak/trumpet-bb-solo.png")
  })

  it("omits key segment when key is empty", () => {
    const result = buildTargetPath("/lib", {
      title: "On Broadway",
      arranger: "Jerry Nowak",
      instrument: "trombone",
      key: "",
      voice: 1,
    })
    expect(result).toBe("/lib/on-broadway--arr-jerry-nowak/trombone-1.png")
  })

  it("omits arranger folder suffix when arranger is empty", () => {
    const result = buildTargetPath("/lib", {
      title: "On Broadway",
      arranger: "",
      instrument: "trumpet",
      key: "Bb",
      voice: 1,
    })
    expect(result).toBe("/lib/on-broadway/trumpet-bb-1.png")
  })

  it("uses custom extension", () => {
    const result = buildTargetPath("/lib", {
      title: "Test",
      arranger: "",
      instrument: "flute",
      key: "",
      voice: 1,
    }, ".jpg")
    expect(result).toBe("/lib/test/flute-1.jpg")
  })
})

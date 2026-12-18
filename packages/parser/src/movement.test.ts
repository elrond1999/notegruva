import { describe, it, expect } from "vitest"
import { isMovementTitle, movementNumber, songHeadingNumber, songNumbers } from "./movement.js"

describe("isMovementTitle", () => {
  it.each([
    "9. Kling",
    "17. We Wish You A Merry Christmas",
    "4. Sangen fra Nord",
    "4. Il est né le divin enfant",
    "VI More Like a Canon",
    "IV Another Kind of Harmony",
    "VII Choral in F-major",
    "I. Allegro",
    "II - Another Melody",
    "“O (from O)\" - Composed by BENOIT JUTRAS",
    "“Kunya Sobé (from Mystère Live)\" - Composed by RENÉ DUPÉRÉ",
    "\"For the First Time in Forever\"",
    "“For the First Time in Forever\"",
  ])("reads %s as a movement", (title) => {
    expect(isMovementTitle(title)).toBe(true)
  })

  it.each([
    "17. mai",
    "9. april 1940",
    "18 Christmas Songs",
    "12 Easy Christmas Songs",
    "13 Music from the TV-series Stardust",
    "I Will Follow Him",
    "V for Vendetta",
    "X Factor",
    "VICTORY",
    "Ivan the Terrible",
    "Cirque Du Soleil",
    "PLAY (warm-ups)",
    "Highlights from FROZEN",
    "153 Freely \"God Help The Outcasts\"",
    "",
  ])("leaves %s a title", (title) => {
    expect(isMovementTitle(title)).toBe(false)
  })
})

describe("movementNumber", () => {
  it.each([
    ["11. O Holy Night", "#11", "O Holy Night"],
    ["6. Il Est Né Le Divin Enfant", "#6", "Il Est Né Le Divin Enfant"],
    ["06. Kling", "#6", "Kling"],
    ["IV Another Kind of Harmony", "rIV", "Another Kind of Harmony"],
    ["I. Allegro", "rI", "Allegro"],
    ["II - Another Melody", "rII", "Another Melody"],
    ["8. Deck The Halls", "#8", "Deck The Halls"],
    ["3. Marche", "#3", "Marche"],
  ])("reads the number of %s", (title, number, name) => {
    expect(movementNumber(title)).toEqual({ number, name })
  })

  it.each([
    "17. mai",
    "1. januar",
    "24. December",
    "17. Mai.",
    "18 Christmas Songs",
    "I Will Follow Him",
    "VICTORY",
    "“For the First Time in Forever\"",
    "",
  ])("reads no number in %s", (title) => {
    expect(movementNumber(title)).toBeUndefined()
  })
})

describe("songHeadingNumber", () => {
  it.each([
    ["5. Stille Nacht", 5],
    ["17. We Wish You A Merry Christmas", 17],
    ["16. 0 Tannenbaum", 16],
    ["7. Jingle Bells", 7],
    ["4. Il est né le divin enfant", 4],
    ["2. Andante", 2],
  ])("reads %s as a song heading", (line, n) => {
    expect(songHeadingNumber(line)).toBe(n)
  })

  it.each([
    "17. mai",
    "3. Bass Clarinet",
    "2. Oboe",
    "1. Solo p sub.",
    "2. Play 83",
    "1. Opt.",
    "2. e",
    "0. Dolce",
    "1. Wws.",
    "IV Another Kind of Harmony",
    "18 Christmas Songs",
  ])("reads no song number in %s", (line) => {
    expect(songHeadingNumber(line)).toBeUndefined()
  })
})

describe("songNumbers", () => {
  const H = 4200
  const at = (text: string, fraction: number) => ({ text, centerY: fraction * H })

  it("reads every song heading above the footer, lowest first", () => {
    const page = [
      at("18 Christmas Songs", 0.03),
      at("9. Kling, glokke, klingeling", 0.6),
      at("Arr.: Jan Petter Hansen", 0.62),
      at("8. Deck The Halls", 0.1),
      at("= 108", 0.12),
      at("12. Footer Line Heading", 0.95),
    ]
    expect(songNumbers(page, H)).toEqual([8, 9])
  })

  it("reads every line when the page height is unknown", () => {
    expect(songNumbers([at("3. Silent Night", 0.95)], 0)).toEqual([3])
  })

  it("reads a number once", () => {
    expect(songNumbers([at("3. Silent Night", 0.2), at("3. Silent Night", 0.6)], H)).toEqual([3])
  })
})

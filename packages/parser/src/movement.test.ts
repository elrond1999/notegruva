import { describe, it, expect } from "vitest"
import { isMovementTitle, movementNumber } from "./movement.js"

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
  ])("reads the number of %s", (title, number, name) => {
    expect(movementNumber(title)).toEqual({ number, name })
  })

  it.each([
    "17. mai",
    "18 Christmas Songs",
    "I Will Follow Him",
    "VICTORY",
    "“For the First Time in Forever\"",
    "",
  ])("reads no number in %s", (title) => {
    expect(movementNumber(title)).toBeUndefined()
  })
})

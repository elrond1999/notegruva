import { describe, expect, it } from "vitest"
import { skewCorrection } from "./skew-correction.js"

describe("skewCorrection", () => {
  it("takes out the whole tilt the sweep measured, whatever the OCR boxes say", () => {
    // PaddleOCR v5 boxes are always upright, so the OCR angle is 0 here.
    expect(skewCorrection({ angle: -2, fromVariance: true }, 0, "sheet")).toBe(2)
    expect(skewCorrection({ angle: 1.5, fromVariance: true }, 0, "cover")).toBe(-1.5)
    expect(skewCorrection({ angle: 0.4, fromVariance: true }, 1.2, "sheet")).toBe(-0.4)
  })

  it("leaves a page the sweep found level alone", () => {
    expect(skewCorrection({ angle: 0, fromVariance: true }, 1, "sheet")).toBe(0)
  })

  it("uses the OCR angle when the sweep found nothing, at half strength on a music page", () => {
    expect(skewCorrection({ angle: 0, fromVariance: false }, 2, "cover")).toBe(-2)
    expect(skewCorrection({ angle: 0, fromVariance: false }, 2, "sheet")).toBe(-1)
  })

  it("falls back to the page-edge angle when neither has an answer", () => {
    expect(skewCorrection({ angle: 3, fromVariance: false }, null, "sheet")).toBe(-3)
  })
})

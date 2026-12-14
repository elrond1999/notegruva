import { describe, it, expect } from "vitest"
import { mainUploadChoice, UPLOAD_ALL_CONFIRM, UPLOAD_UNAPPROVED_CONFIRM } from "./upload-choice"

describe("mainUploadChoice", () => {
  it("sends the approved pages with no question when some page is approved", () => {
    expect(mainUploadChoice(false)).toEqual({ pages: "approved", confirm: null })
  })

  it("asks, then sends every page, when no page is approved", () => {
    expect(mainUploadChoice(true)).toEqual({ pages: "all", confirm: UPLOAD_UNAPPROVED_CONFIRM })
  })
})

describe("the upload questions", () => {
  it("say that no page is approved when the main button offers every page", () => {
    expect(UPLOAD_UNAPPROVED_CONFIRM).toMatch(/^Ingen sider er godkjent ennå\./)
  })

  it("both say that only the version the set uses goes up", () => {
    for (const question of [UPLOAD_ALL_CONFIRM, UPLOAD_UNAPPROVED_CONFIRM]) {
      expect(question).toContain("Hver side lastes opp én gang, i versjonen notesettet bruker.")
      expect(question).toContain("Eldre versjoner av en side blir værende i Notegruva.")
    }
  })
})

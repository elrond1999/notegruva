import { describe, it, expect } from "vitest"
import { findShareLinks, parseShareLinks, describeShareLinks } from "./email-share-links.js"

/** What Gmail actually puts in the HTML part once it swaps the attachments. */
const GMAIL_DRIVE_BODY = `
<div dir="ltr">Her er notene<br clear="all"><div><br></div>
<div class="gmail_chip gmail_drive_chip">
  <a href="https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUv/view?usp=drive_web&amp;authuser=0"
     target="_blank"><img src="https://ssl.gstatic.com/docs/doclist/images/icon_11_pdf_list.png">
  Spider-Man.pdf</a>
</div></div>`

describe("findShareLinks", () => {
  it("finds the Drive link Gmail leaves behind", () => {
    const links = findShareLinks(null, GMAIL_DRIVE_BODY)
    expect(links).toHaveLength(1)
    expect(links[0].provider).toBe("google-drive")
    // The href is HTML-escaped in the source; the stored link must be usable.
    expect(links[0].url).toContain("&authuser=0")
    expect(links[0].url).not.toContain("&amp;")
  })

  it("reads the plain-text alternative too", () => {
    const links = findShareLinks("Filene ligger her: https://we.tl/t-AbCdEf123", null)
    expect(links.map((l) => l.provider)).toEqual(["wetransfer"])
  })

  it("drops the sentence's punctuation from the URL", () => {
    const links = findShareLinks("Se https://1drv.ms/b/s!AbCdEf.", null)
    expect(links[0].url).toBe("https://1drv.ms/b/s!AbCdEf")
  })

  it("recognises a Mail Drop link by its wrapper page", () => {
    const links = findShareLinks(
      "https://www.icloud.com/attachment/?u=https%3A%2F%2Fcvws.icloud-content.com%2FB%2FAbC",
      null,
    )
    expect(links[0].provider).toBe("icloud-mail-drop")
  })

  it("ignores ordinary links on hosts that also serve share links", () => {
    // A signature link to a public Google page is not a delivery of notes.
    const body =
      '<a href="https://docs.google.com/forms/about/">skjema</a>' +
      '<a href="https://www.dropbox.com/about">om oss</a>' +
      '<a href="https://notegruva.no">Notegruva</a>'
    expect(findShareLinks(null, body)).toEqual([])
  })

  it("keeps a tenant SharePoint share but not a plain intranet page", () => {
    const share = findShareLinks(
      null,
      '<a href="https://contoso-my.sharepoint.com/:b:/g/personal/ola_contoso_no/AbCdEf">noter</a>',
    )
    expect(share.map((l) => l.provider)).toEqual(["onedrive"])
    expect(findShareLinks(null, "https://contoso.sharepoint.com/sites/korps/Delte%20dokumenter")).toEqual([])
  })

  it("reports each distinct link once", () => {
    // The same link appears in both body parts, and twice in the HTML (the
    // chip wraps it in an anchor around an image).
    const url = "https://drive.google.com/file/d/1AbC/view"
    const links = findShareLinks(url, `<a href="${url}">a</a><a href="${url}">b</a>`)
    expect(links).toHaveLength(1)
  })

  it("has nothing to say about an ordinary message", () => {
    expect(findShareLinks("Hei, her kommer notene til lørdag.", null)).toEqual([])
    expect(findShareLinks(null, null)).toEqual([])
  })
})

describe("parseShareLinks", () => {
  it("keeps only entries it can trust", () => {
    const mixed = [
      { provider: "google-drive", providerName: "Google Drive", url: "https://drive.google.com/x" },
      { provider: "google-drive", url: "https://drive.google.com/y" },
      null,
      "nonsense",
    ]
    expect(parseShareLinks(mixed)).toHaveLength(1)
  })

  it("treats a missing value as no links", () => {
    expect(parseShareLinks(null)).toEqual([])
    expect(parseShareLinks({ url: "x" })).toEqual([])
  })
})

describe("describeShareLinks", () => {
  it("names the provider so the sender knows what happened", () => {
    const message = describeShareLinks(findShareLinks(null, GMAIL_DRIVE_BODY))
    expect(message).toContain("Google Drive")
    expect(message).toContain("18 MB")
  })

  it("names each provider once when a message mixes them", () => {
    const links = findShareLinks("https://we.tl/t-A https://we.tl/t-B https://drive.google.com/file/d/1/view", null)
    const message = describeShareLinks(links)
    expect(message.match(/WeTransfer/g)).toHaveLength(1)
    expect(message).toContain("Google Drive")
  })
})

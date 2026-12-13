// Rasterize only the sanitized engraving; omit selection, cursor, and editor overlays.
export async function savePdf(
  markup: string,
  title: string,
  label: string,
  progress: (i: number, n: number) => void,
) {
  const { PDFDocument, PageSizes } = await import("pdf-lib")
  const pdf = await PDFDocument.create()
  pdf.setTitle(title + " · " + label)
  const parsed = new DOMParser().parseFromString("<main>" + markup + "</main>", "text/html")
  const pages = Array.from(parsed.querySelectorAll<SVGSVGElement>("main > svg"))
  if (!pages.length) throw Error("Vent til notene er ferdig satt.")
  const [w, h] = PageSizes.A4
  const canvas = document.createElement("canvas")
  const scale = 4
  canvas.width = Math.round(w * scale)
  canvas.height = Math.round(h * scale)
  const ctx = canvas.getContext("2d", { alpha: false })!
  ctx.scale(scale, scale)
  for (const [index, svg] of pages.entries()) {
    progress(index + 1, pages.length)
    svg.querySelectorAll(".bounding-box,.placeholder").forEach((el) => el.remove())
    const style = document.createElementNS("http://www.w3.org/2000/svg", "style")
    style.textContent =
      "ellipse,path,polygon,polyline,rect{stroke:currentColor}.dir,.dynam,.mNum{font-style:italic}"
    svg.prepend(style)
    const view = svg.viewBox.baseVal
    const ratio = Math.min((w - 52) / view.width, (h - 98) / view.height)
    const width = view.width * ratio,
      height = view.height * ratio
    svg.setAttribute("width", String(Math.ceil(width * scale)))
    svg.setAttribute("height", String(Math.ceil(height * scale)))
    const img = new Image()
    const url = URL.createObjectURL(
      new Blob([new XMLSerializer().serializeToString(svg)], { type: "image/svg+xml" }),
    )
    try {
      img.src = url
      await img.decode()
      ctx.fillStyle = "white"
      ctx.fillRect(0, 0, w, h)
      ctx.fillStyle = "#111"
      ctx.font = "bold 19px Georgia,serif"
      ctx.textAlign = "left"
      ctx.fillText(title, 28, 37, w * 0.55)
      ctx.textAlign = "right"
      ctx.font = "12px Arial"
      ctx.fillText(label, w - 28, 36, w * 0.36)
      ctx.fillRect(28, 47, w - 56, 0.65)
      ctx.drawImage(img, (w - width) / 2, 57, width, height)
      ctx.textAlign = "left"
      ctx.font = "9px Arial"
      ctx.fillText("Notegruva  ·  Kontrollutkast", 28, h - 20)
      ctx.textAlign = "right"
      ctx.fillText(index + 1 + " / " + pages.length, w - 28, h - 20)
      const bytes = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob((blob) => (blob ? resolve(blob) : reject(Error("PDF-feil"))), "image/png"),
      )
      const page = pdf.addPage(PageSizes.A4)
      page.drawImage(await pdf.embedPng(await bytes.arrayBuffer()), { x: 0, y: 0, width: w, height: h })
    } finally {
      URL.revokeObjectURL(url)
    }
  }
  const a = document.createElement("a")
  a.download = title + " - " + label + ".pdf"
  a.href = URL.createObjectURL(new Blob([new Uint8Array(await pdf.save())], { type: "application/pdf" }))
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}

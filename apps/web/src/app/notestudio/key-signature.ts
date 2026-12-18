export function keyAlter(step: string, fifths: number) {
  if (!step || !fifths) return 0
  return (fifths < 0 ? "BEADGCF" : "FCGDAEB").slice(0, Math.abs(fifths)).includes(step)
    ? Math.sign(fifths)
    : 0
}

// A printed accidental protects this staff position until the barline.
// Ties are a single sounding note, so never propose a change to just one end.
export function measureHints() {
  const marked = new Set<string>()
  return (note: Element, fifths: number) => {
    const step = note.querySelector("pitch > step")?.textContent
    if (!step) return
    const staff = note.querySelector("staff")?.textContent ?? "1"
    const position = staff + "/" + step + note.querySelector("pitch > octave")?.textContent
    if (note.querySelector("accidental")) marked.add(position)
    if (marked.has(position) || note.querySelector("tie, tied")) return
    return keyAlter(step, fifths)
  }
}

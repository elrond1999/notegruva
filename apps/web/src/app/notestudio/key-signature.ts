export function keyAlter(step: string, fifths: number) {
  if (!step || !fifths) return 0
  return (fifths < 0 ? "BEADGCF" : "FCGDAEB").slice(0, Math.abs(fifths)).includes(step)
    ? Math.sign(fifths)
    : 0
}

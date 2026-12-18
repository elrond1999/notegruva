/** OCR sometimes reads a stamp or a closing bracket as a second author. */
export function cleanCreditNames(names: readonly string[]): string[] {
  return names.map(name => {
    const trimmed = name.trim().replace(/[,;:]+$/, "").trimEnd()
    // Retain balanced aliases, initials, accents and group names like P!nk.
    if (!trimmed.endsWith(")") || trimmed.includes("(")) return trimmed
    return trimmed.replace(/[,;:\s)]+$/, "")
  }).filter(name => name.length > 0 && !/^[\s.,;:()[\]{}]+$/.test(name))
}

/** Remove credit labels and separators that OCR captured with the name. */
export function cleanOcrCreditNames(names: readonly string[]): string[] {
  return cleanCreditNames(names.map((name) =>
    name.trim()
      .replace(/^(?:arranged\s+by|arr\b|by\b)(?:[\s.,;:]+|$)/i, "")
      .replace(/^[,;:\s]+/, ""),
  ))
}

import { cleanOcrCreditNames } from "@notegruva/core/credit-names"
import { isCatalogCreditTitle } from "@notegruva/core/pipeline"

// Be conservative. Short titles, numbers, punctuation and unfamiliar languages
// are all normal in a music catalogue.
export function brokenTitle(value: string | null | undefined) {
  const title = value?.trim()
  if (!title) return true
  return (
    isCatalogCreditTitle(title) ||
    !/[\p{L}\p{N}]/u.test(title) ||
    /\uFFFD.*\uFFFD/u.test(title) ||
    /^[^\p{L}\p{N}\s]+(?=\S*\d\S*\d\S*\d)(?=\S*\p{L}\S*\p{L})\S{7,}(?:\s+\p{L})?$/u.test(title)
  )
}

type Source = { originalName: string; ignoredAt?: unknown; duplicateOfId?: string | null }

export function filenameTitle(files: Source[]) {
  const names = new Set<string>()
  for (const file of files) {
    if (file.ignoredAt || file.duplicateOfId) continue
    const name = file.originalName
      .split(/[\\/]/)
      .pop()!
      .replace(/(?: \((?:side|del) \d+\))+$/i, "")
      .replace(/\.(?:pdf|png|jpe?g|tiff?|bmp|webp)$/i, "")
      .replace(/_/g, " ")
      .trim()
    if (
      /^SKM[ -]+[A-Z]?\d{8,}$/i.test(name) ||
      brokenTitle(name) ||
      !/\p{L}/u.test(name) ||
      /^(?:scan|skann|image|img|dsc|page|side|document|dokument|untitled|uten tittel)[\d .()-]*$/i.test(name)
    )
      continue
    names.add(name)
    if (names.size > 1) return null
  }
  return [...names][0] ?? null
}

export function setTitleForDisplay(set: { title: string | null; titleManual: boolean }, files: Source[], commonTitle?: string | null) {
  if (set.titleManual || !brokenTitle(set.title)) return set.title
  return commonTitle || (set.title?.trim() ? filenameTitle(files) : null)
}

export function displayCredits(set: {
  typedFields: readonly string[] | null
  arranger: string[] | null
  composer: string[] | null
}) {
  const clean = (field: "composer" | "arranger") => {
    const names = set[field]
    return !names || set.typedFields?.includes(field) ? names : cleanOcrCreditNames(names)
  }
  return { arranger: clean("arranger"), composer: clean("composer") }
}

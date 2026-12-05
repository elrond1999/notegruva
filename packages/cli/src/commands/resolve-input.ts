import fs from "node:fs/promises"
import path from "node:path"

export interface InputFile {
  filePath: string
  fileName: string
}

/**
 * Resolve an input path to a list of files. Accepts either a single file
 * or a directory. When given a directory, returns all files matching the
 * provided extensions set.
 */
export async function resolveInput(
  input: string,
  extensions: Set<string>,
): Promise<InputFile[]> {
  let stat
  try {
    stat = await fs.stat(input)
  } catch {
    console.error(`Input not found: ${input}`)
    return []
  }

  if (stat.isFile()) {
    const ext = path.extname(input).toLowerCase()
    if (!extensions.has(ext)) {
      console.error(`Unsupported file type: ${ext}`)
      return []
    }
    return [{ filePath: input, fileName: path.basename(input) }]
  }

  const entries = await fs.readdir(input)
  return entries
    .filter((f) => extensions.has(path.extname(f).toLowerCase()))
    .map((f) => ({ filePath: path.join(input, f), fileName: f }))
}

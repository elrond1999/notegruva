/**
 * Temporary in-memory store for files dropped on the home page.
 * Files are stashed here before navigating to the new note set page,
 * which picks them up on mount.
 */
let pending: File[] = []

export function stashPendingFiles(files: File[]) {
  pending = files
}

export function takePendingFiles(): File[] {
  const files = pending
  pending = []
  return files
}

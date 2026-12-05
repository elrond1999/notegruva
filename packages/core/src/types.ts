export interface SongMetadata {
  title: string
  arranger: string
}

export interface PageFiling {
  title: string
  arranger: string
  instrument: string
  key: string
  voice: number
}

export interface LibraryEntry {
  song: SongMetadata
  instrument: string
  voice: number
  filePath: string
}

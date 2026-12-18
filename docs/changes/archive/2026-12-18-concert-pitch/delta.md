## docs/use-cases.md
In Notestudio the mixer adjusts each pitched part by semitones for playback. A score can highlight possible clashes for review. Written notes stay intact.

## docs/spec/storage-and-database.md
An explicit MusicXML transposition takes precedence. Missing shifts can be inferred on open from instrument metadata and compatible key signatures. Mixer offsets are session only. New AI readings resolve unmarked pitches against the key and measure accidentals. Harmony checks run locally.

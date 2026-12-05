import { customAlphabet, nanoid } from "nanoid"

export function createId(): string {
  return nanoid()
}

/**
 * Alphabet for inbound-email tokens. Lowercase only (SMTP local parts are
 * case-insensitive in practice, so mixed case would let two orgs collide), and
 * without the characters people misread when copying an address off a screen
 * into a scanner's address book: `i`/`l`/`1`, `o`/`0`.
 */
const INBOX_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"

/** 12 chars over a 31-symbol alphabet ≈ 59 bits — the address *is* the
 *  credential for the email channel, so it must not be enumerable. */
const inboxToken = customAlphabet(INBOX_ALPHABET, 12)

/** Local part of an org's inbound ingestion address (see lib/org-inbox.ts). */
export function createInboxToken(): string {
  return inboxToken()
}

/** SFTP username: `ng` + 8 chars. Typed into a printer's small screen, so it
 *  uses the same misread-free alphabet as the inbox token. Not a secret on its
 *  own; it only has to be unique. */
const sftpUsernameSuffix = customAlphabet(INBOX_ALPHABET, 8)

export function createSftpUsername(): string {
  return `ng${sftpUsernameSuffix()}`
}

/** SFTP password: 16 chars over 31 symbols ≈ 79 bits. Stored only as a hash
 *  (lib/sftp-account.ts), shown once when created. */
const sftpPassword = customAlphabet(INBOX_ALPHABET, 16)

export function createSftpPassword(): string {
  return sftpPassword()
}

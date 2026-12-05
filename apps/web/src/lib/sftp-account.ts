/**
 * The SFTP ingestion channel's credential: one login per organization.
 *
 * The SFTP gateway (`apps/sftp-gateway`) asks the app to check each login, so
 * the password hash never leaves the database. The login is write-only by
 * construction in the gateway, so a leaked password lets someone upload into
 * the org's batch and nothing more; the response is a new password, which
 * replaces the old one at once. See docs/spec.md, *SFTP ingestion*.
 */
import { randomBytes, scrypt, timingSafeEqual } from "node:crypto"
import { promisify } from "node:util"
import { db } from "@/db/index"
import { sftpAccounts } from "@/db/schema"
import { eq } from "drizzle-orm"
import { createSftpPassword, createSftpUsername } from "@/lib/ids"

const scryptAsync = promisify(scrypt) as (
  password: string,
  salt: Buffer,
  keylen: number,
) => Promise<Buffer>

const KEY_LENGTH = 32

/** `scrypt$<salt hex>$<key hex>`, with Node's default cost parameters. */
export async function hashSftpPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  const key = await scryptAsync(password, salt, KEY_LENGTH)
  return `scrypt$${salt.toString("hex")}$${key.toString("hex")}`
}

export async function verifySftpPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, saltHex, keyHex] = stored.split("$")
  if (scheme !== "scrypt" || !saltHex || !keyHex) return false
  const expected = Buffer.from(keyHex, "hex")
  const actual = await scryptAsync(password, Buffer.from(saltHex, "hex"), expected.length)
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

/** Public SFTP host name, shown in the printer setup instructions. */
export function getSftpHost(): string {
  return process.env.SFTP_PUBLIC_HOST?.trim() || "sftp.notegruva.no"
}

export interface SftpAccountInfo {
  username: string
  createdAt: Date
  rotatedAt: Date | null
  lastLoginAt: Date | null
}

export async function getSftpAccount(orgId: string): Promise<SftpAccountInfo | null> {
  const row = await db.query.sftpAccounts.findFirst({
    where: eq(sftpAccounts.orgId, orgId),
    columns: { username: true, createdAt: true, rotatedAt: true, lastLoginAt: true },
  })
  return row ?? null
}

/**
 * Create the org's login, or give it a new password. The username is kept on
 * rotation so the printer setup only needs the password changed. Returns the
 * plaintext password: the only time it exists outside the printer.
 */
export async function issueSftpPassword(
  orgId: string,
): Promise<{ username: string; password: string }> {
  const password = createSftpPassword()
  const passwordHash = await hashSftpPassword(password)
  const existing = await getSftpAccount(orgId)
  if (existing) {
    await db
      .update(sftpAccounts)
      .set({ passwordHash, rotatedAt: new Date() })
      .where(eq(sftpAccounts.orgId, orgId))
    return { username: existing.username, password }
  }
  const username = createSftpUsername()
  await db.insert(sftpAccounts).values({ orgId, username, passwordHash }).onConflictDoNothing()
  // A concurrent first create won the insert: rotate that row instead, so the
  // password returned here is the one that works.
  const row = await getSftpAccount(orgId)
  if (row && row.username !== username) {
    await db
      .update(sftpAccounts)
      .set({ passwordHash, rotatedAt: new Date() })
      .where(eq(sftpAccounts.orgId, orgId))
    return { username: row.username, password }
  }
  return { username, password }
}

/** The org a username belongs to, without checking a password. */
export async function resolveOrgBySftpUsername(username: string): Promise<string | null> {
  const row = await db.query.sftpAccounts.findFirst({
    where: eq(sftpAccounts.username, username.trim().toLowerCase()),
    columns: { orgId: true },
  })
  return row?.orgId ?? null
}

/** Check a login. Returns the org on success and records the login time. */
export async function verifySftpLogin(username: string, password: string): Promise<string | null> {
  const row = await db.query.sftpAccounts.findFirst({
    where: eq(sftpAccounts.username, username.trim().toLowerCase()),
    columns: { orgId: true, passwordHash: true },
  })
  if (!row) return null
  if (!(await verifySftpPassword(password, row.passwordHash))) return null
  await db
    .update(sftpAccounts)
    .set({ lastLoginAt: new Date() })
    .where(eq(sftpAccounts.orgId, row.orgId))
  return row.orgId
}

import pg from "pg"
import { drizzle } from "drizzle-orm/node-postgres"
import { sql } from "drizzle-orm"

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 })
const db = drizzle(pool)

async function reset() {
  console.log("Dropping all tables...")

  await db.execute(sql`DROP TABLE IF EXISTS "stage_runs" CASCADE`)
  await db.execute(sql`DROP TABLE IF EXISTS "files" CASCADE`)
  await db.execute(sql`DROP TABLE IF EXISTS "note_sets" CASCADE`)
  await db.execute(sql`DROP TABLE IF EXISTS "groups" CASCADE`)
  await db.execute(sql`DROP TYPE IF EXISTS "stage_status" CASCADE`)
  await db.execute(sql`DROP TYPE IF EXISTS "note_set_pipeline_status" CASCADE`)
  await db.execute(sql`DROP TYPE IF EXISTS "file_status" CASCADE`)
  await db.execute(sql`DROP TYPE IF EXISTS "group_status" CASCADE`)
  await db.execute(sql`DROP TYPE IF EXISTS "storage_mode" CASCADE`)

  // Also drop drizzle's migration tracking table so migrations can re-run
  await db.execute(sql`DROP TABLE IF EXISTS "__drizzle_migrations" CASCADE`)

  console.log("Done. Run `pnpm db:migrate` to recreate.")
  await pool.end()
}

reset().catch((err) => {
  console.error(err)
  process.exit(1)
})

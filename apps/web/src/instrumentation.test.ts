import { describe, expect, it } from "vitest"
import { isDirectDatabaseUrl } from "./instrumentation"

describe("isDirectDatabaseUrl", () => {
  it("flags a Neon host without -pooler", () => {
    expect(isDirectDatabaseUrl("postgresql://u:p@ep-x.eu-central-1.aws.neon.tech/db")).toBe(true)
    expect(isDirectDatabaseUrl("postgresql://u:p@ep-x-pooler.eu-central-1.aws.neon.tech/db")).toBe(false)
  })

  it("flags PlanetScale unless it uses the PgBouncer port 6432", () => {
    expect(isDirectDatabaseUrl("postgresql://u:p@abc.horizon.psdb.cloud:5432/postgres")).toBe(true)
    expect(isDirectDatabaseUrl("postgresql://u:p@abc.horizon.psdb.cloud/postgres")).toBe(true)
    expect(isDirectDatabaseUrl("postgresql://u:p@abc.horizon.psdb.cloud:6432/postgres")).toBe(false)
  })

  it("leaves local, unknown and unparseable URLs alone", () => {
    expect(isDirectDatabaseUrl("postgresql://postgres@127.0.0.1:5432/postgres")).toBe(false)
    expect(isDirectDatabaseUrl("postgresql://u:p@db.example.com/db")).toBe(false)
    expect(isDirectDatabaseUrl("not a url")).toBe(false)
  })
})

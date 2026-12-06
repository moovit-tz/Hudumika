import { drizzle } from "drizzle-orm/better-sqlite3"
import Database from "better-sqlite3"
import * as schema from "@/db/schema"
import path from "path"

const globalForDb = globalThis as unknown as { db: ReturnType<typeof drizzle> }

function createDb() {
  const sqlite = new Database(path.join(process.cwd(), "gereji.db"))
  sqlite.pragma("journal_mode = WAL")
  sqlite.pragma("foreign_keys = ON")
  return drizzle(sqlite, { schema })
}

export const db = globalForDb.db || createDb()

if (process.env.NODE_ENV !== "production") globalForDb.db = db

export type DB = typeof db

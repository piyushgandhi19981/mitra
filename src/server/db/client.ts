import "server-only";
import { mkdirSync } from "node:fs";
import path from "node:path";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { dataDir, databaseUrl, isHosted, isVercel } from "../env";
import { AppError } from "../errors";
import { log } from "../log";
import { migrations } from "./migrations";
import * as schema from "./schema";

export type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

interface Handle {
  db: Database;
  close(): Promise<void>;
}

/** Kept on `globalThis` so hot reloading in development reuses one connection. */
const store = globalThis as typeof globalThis & { __mitraDb?: Promise<Handle> };

/**
 * Hosted: any Postgres (Neon's free plan is the documented choice).
 * Local: PGlite, a real Postgres compiled to WebAssembly that stores its data in `.data/`,
 * so a beginner does not need to install a database server.
 */
async function open(): Promise<Handle> {
  const url = databaseUrl();
  if (url) return openPostgres(url);
  if (isHosted()) throw new AppError("setup_required", "No database is connected yet.", 503);
  return openPglite(path.join(dataDir(), "db"));
}

const LEDGER = "CREATE TABLE IF NOT EXISTS schema_migrations (id text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())";

async function openPostgres(connectionString: string): Promise<Handle> {
  const { Pool } = await import("pg");
  const { drizzle } = await import("drizzle-orm/node-postgres");

  const url = new URL(connectionString);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) || url.searchParams.get("sslmode") === "disable";
  // TLS is configured explicitly below, always with certificate verification.
  url.searchParams.delete("sslmode");
  url.searchParams.delete("channel_binding");
  const pool = new Pool({
    connectionString: url.toString(),
    ssl: local ? false : { rejectUnauthorized: true },
    max: 5,
    idleTimeoutMillis: 5_000,
    connectionTimeoutMillis: 15_000,
  });
  pool.on("error", (error) => log.warn("Idle database connection dropped", { error: error.message }));
  if (isVercel()) {
    const { attachDatabasePool } = await import("@vercel/functions");
    attachDatabasePool(pool);
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // One instance migrates at a time; the others wait here and then find nothing to do.
    await client.query("SELECT pg_advisory_xact_lock(7205759403)");
    await client.query(LEDGER);
    const done = new Set((await client.query<{ id: string }>("SELECT id FROM schema_migrations")).rows.map((row) => row.id));
    for (const migration of migrations) {
      if (done.has(migration.id)) continue;
      await client.query(migration.sql);
      await client.query("INSERT INTO schema_migrations (id) VALUES ($1)", [migration.id]);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  return { db: drizzle(pool, { schema }) as unknown as Database, close: () => pool.end() };
}

async function openPglite(directory: string): Promise<Handle> {
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  if (directory !== "memory://") mkdirSync(directory, { recursive: true, mode: 0o700 });
  const client = await PGlite.create(directory);
  await client.transaction(async (tx) => {
    await tx.exec(LEDGER);
    const done = new Set((await tx.query<{ id: string }>("SELECT id FROM schema_migrations")).rows.map((row) => row.id));
    for (const migration of migrations) {
      if (done.has(migration.id)) continue;
      await tx.exec(migration.sql);
      await tx.query("INSERT INTO schema_migrations (id) VALUES ($1)", [migration.id]);
    }
  });
  return { db: drizzle(client, { schema }) as unknown as Database, close: () => client.close() };
}

export async function getDb(): Promise<Database> {
  store.__mitraDb ??= open();
  try {
    return (await store.__mitraDb).db;
  } catch (error) {
    // Do not cache a failure: the database may simply have been waking up.
    store.__mitraDb = undefined;
    throw error;
  }
}

/** Test helper: a private in-memory database with the full schema. */
export async function useMemoryDatabase(): Promise<Database> {
  const previous = await store.__mitraDb?.catch(() => undefined);
  await previous?.close();
  store.__mitraDb = openPglite("memory://");
  return (await store.__mitraDb).db;
}

export async function closeDb(): Promise<void> {
  const handle = await store.__mitraDb?.catch(() => undefined);
  store.__mitraDb = undefined;
  await handle?.close();
}

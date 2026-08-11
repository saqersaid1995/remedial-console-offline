import initSqlJs, { type Database, type SqlJsStatic } from "sql.js";
// Vite inlines this as a base64 data: URI (build.assetsInlineLimit is
// raised in vite.config.ts specifically so this ~1MB file qualifies).
// Passing the bytes directly via `wasmBinary` means initSqlJs never calls
// fetch()/locateFile at all — required because fetch() against a sibling
// file is blocked by Chrome under file://.
import wasmDataUri from "sql.js/dist/sql-wasm.wasm?url";
import schemaSql from "./schema.sql?raw";
import { loadPersistedDb, scheduleAutosave, flushAutosave } from "./persistence";

function dataUriToArrayBuffer(uri: string): ArrayBuffer {
  const base64 = uri.slice(uri.indexOf(",") + 1);
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  // sql.js's wasmBinary option requires a real ArrayBuffer, not the
  // ArrayBufferLike that Uint8Array#buffer is typed as in newer TS libs —
  // this Uint8Array is freshly allocated (not a view into a larger
  // buffer), so .buffer is safe to treat as a plain ArrayBuffer.
  return bytes.buffer as ArrayBuffer;
}

let SQL: SqlJsStatic | null = null;
let db: Database | null = null;
let initPromise: Promise<Database> | null = null;

// schema.sql uses CREATE TABLE/INDEX/VIEW IF NOT EXISTS throughout, so
// re-running it against an already-persisted (or just-imported) database is
// safe and only creates whatever tables/indexes are missing. This is the
// only migration mechanism in the app: a persisted IndexedDB snapshot (or an
// imported .sqlite backup) can predate later additions to schema.sql, and
// without reconciling it against the current schema on every load, features
// added after someone's first launch (e.g. the local_files table backing
// notice-template uploads) silently fail with "no such table" on existing
// installs while working fine for brand-new ones.
function ensureSchema(d: Database) {
  d.run(schemaSql);
}

async function createFreshDb(sql: SqlJsStatic): Promise<Database> {
  const d = new sql.Database();
  ensureSchema(d);
  return d;
}

export async function getDb(): Promise<Database> {
  if (db) return db;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    SQL = await initSqlJs({ wasmBinary: dataUriToArrayBuffer(wasmDataUri) });
    const persisted = await loadPersistedDb();
    if (persisted) {
      db = new SQL.Database(persisted);
      ensureSchema(db);
    } else {
      db = await createFreshDb(SQL);
    }
    return db;
  })();

  return initPromise;
}

/** Run a write statement (INSERT/UPDATE/DELETE/DDL) and schedule an autosave. */
export async function run(sql: string, params: unknown[] = []): Promise<void> {
  const d = await getDb();
  d.run(sql, params as never);
  scheduleAutosave(d);
}

/** Run a read query and return all rows as plain objects. */
export async function queryAll<T = Record<string, unknown>>(
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  const d = await getDb();
  const stmt = d.prepare(sql);
  try {
    stmt.bind(params as never);
    const rows: T[] = [];
    while (stmt.step()) rows.push(stmt.getAsObject() as T);
    return rows;
  } finally {
    stmt.free();
  }
}

export async function queryOne<T = Record<string, unknown>>(
  sql: string,
  params: unknown[] = [],
): Promise<T | null> {
  const rows = await queryAll<T>(sql, params);
  return rows[0] ?? null;
}

/** Run a function inside a SQLite transaction; rolls back on throw. */
export async function transaction<T>(fn: () => Promise<T>): Promise<T> {
  const d = await getDb();
  d.run("BEGIN");
  try {
    const result = await fn();
    d.run("COMMIT");
    scheduleAutosave(d);
    return result;
  } catch (err) {
    d.run("ROLLBACK");
    throw err;
  }
}

/** Replace the entire in-memory database (used by Import/Restore). */
export async function replaceDb(bytes: Uint8Array): Promise<void> {
  if (!SQL) SQL = await initSqlJs({ wasmBinary: dataUriToArrayBuffer(wasmDataUri) });
  db = new SQL.Database(bytes);
  ensureSchema(db);
  await flushAutosave(db);
}

export async function exportDb(): Promise<Uint8Array> {
  const d = await getDb();
  return d.export();
}

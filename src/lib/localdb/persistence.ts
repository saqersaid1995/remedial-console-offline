import { get, set, createStore } from "idb-keyval";
import type { Database } from "sql.js";
import { toast } from "sonner";

const store = createStore("remedial-console", "snapshots");
const SNAPSHOT_KEY = "db";
const AUTOSAVE_DEBOUNCE_MS = 800;

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let pendingDb: Database | null = null;

/** Load the last IndexedDB-autosaved database bytes, if any (first-run = null). */
export async function loadPersistedDb(): Promise<Uint8Array | null> {
  try {
    const bytes = await get<Uint8Array>(SNAPSHOT_KEY, store);
    return bytes ?? null;
  } catch {
    return null;
  }
}

async function doSave(d: Database) {
  const bytes = d.export();
  try {
    await set(SNAPSHOT_KEY, bytes, store);
  } catch (err) {
    // IndexedDB writes can fail (quota exceeded, private browsing, or
    // restricted under file://) with no other feedback path — the caller is
    // usually a fire-and-forget scheduled save, so surface it directly here
    // instead of letting it become a silent unhandled rejection that leaves
    // the user's latest changes unsaved with no indication anything's wrong.
    toast.error(
      `Failed to save your changes locally: ${err instanceof Error ? err.message : String(err)}. Export a backup from Settings before closing this tab.`,
    );
    throw err;
  }
}

/** Debounced autosave — called after every mutating shim operation. */
export function scheduleAutosave(d: Database) {
  pendingDb = d;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    // Clear pendingDb before handing off to doSave (not after it resolves):
    // this was the source of a real bug — pendingDb previously stayed set
    // to this same (now up-to-date) reference indefinitely, so a *later*
    // event (e.g. the beforeunload listener firing after an unrelated
    // replaceDb() call swapped in a different Database object) would
    // re-save this stale snapshot and silently clobber newer data. Found
    // via an end-to-end test: delete a file, then Import a previously
    // exported copy that still had it — after reload the file was gone,
    // because beforeunload re-saved the stale pre-import state on top of
    // the correctly-imported one.
    const toSave = pendingDb;
    pendingDb = null;
    // doSave() already surfaces failures via toast; swallow the rejection
    // here so it doesn't also show up as an unhandled promise rejection.
    if (toSave) void doSave(toSave).catch(() => {});
  }, AUTOSAVE_DEBOUNCE_MS);
}

/** Force an immediate save, bypassing the debounce (used after Import). */
export async function flushAutosave(d: Database) {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  // This save supersedes anything previously scheduled — see the note in
  // scheduleAutosave about why a stale pendingDb reference is dangerous.
  pendingDb = null;
  await doSave(d);
}

// Best-effort flush on tab close — IndexedDB writes are async so this is a
// courtesy, not a guarantee; the 800ms debounce keeps the worst-case gap
// small.
if (typeof window !== "undefined") {
  window.addEventListener("beforeunload", () => {
    if (pendingDb) void doSave(pendingDb).catch(() => {});
  });
}

export function exportFilename(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `remedial-console-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.sqlite`;
}

export function downloadDbFile(bytes: Uint8Array) {
  const blob = new Blob([bytes as unknown as BlobPart], { type: "application/x-sqlite3" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = exportFilename();
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function readDbFile(file: File): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error ?? new Error("Failed to read file"));
    reader.readAsArrayBuffer(file);
  });
}

import { get, set, createStore } from "idb-keyval";
import type { Database } from "sql.js";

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
  await set(SNAPSHOT_KEY, bytes, store);
}

/** Debounced autosave — called after every mutating shim operation. */
export function scheduleAutosave(d: Database) {
  pendingDb = d;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    if (pendingDb) void doSave(pendingDb);
  }, AUTOSAVE_DEBOUNCE_MS);
}

/** Force an immediate save, bypassing the debounce (used after Import). */
export async function flushAutosave(d: Database) {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  await doSave(d);
}

// Best-effort flush on tab close — IndexedDB writes are async so this is a
// courtesy, not a guarantee; the 800ms debounce keeps the worst-case gap
// small.
if (typeof window !== "undefined") {
  window.addEventListener("beforeunload", () => {
    if (pendingDb) void doSave(pendingDb);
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

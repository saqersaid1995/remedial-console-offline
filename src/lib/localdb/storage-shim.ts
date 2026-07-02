// Mimics the tiny subset of supabase.storage.from(bucket).{list,upload,
// download,remove} actually used by the online app (notice-dialog.tsx,
// notice-template-manager.tsx), backed by the `local_files` BLOB table
// instead of a Supabase Storage bucket. The online app namespaced paths by
// user id (`${uid}/notice.docx`); offline there's one local install, so
// paths are just plain names ("notice.docx").
import { run, queryAll, queryOne } from "./db";

type FileMeta = { name: string; updated_at: string; metadata: { size: number } };

function bucket(_name: string) {
  return {
    async list(_prefix?: string, opts?: { limit?: number }): Promise<{ data: FileMeta[] | null; error: Error | null }> {
      try {
        const rows = await queryAll<{ path: string; updated_at: string; size: number }>(
          `SELECT path, updated_at, length(data) as size FROM local_files ORDER BY path LIMIT ?`,
          [opts?.limit ?? 100],
        );
        return {
          data: rows.map((r) => ({ name: r.path, updated_at: r.updated_at, metadata: { size: r.size } })),
          error: null,
        };
      } catch (err) {
        return { data: null, error: err instanceof Error ? err : new Error(String(err)) };
      }
    },

    async upload(
      path: string,
      file: File | Blob,
      opts?: { upsert?: boolean; contentType?: string },
    ): Promise<{ data: { path: string } | null; error: Error | null }> {
      try {
        const buf = new Uint8Array(await file.arrayBuffer());
        const contentType = opts?.contentType ?? (file instanceof File ? file.type : "") ?? "application/octet-stream";
        await run(
          `INSERT INTO local_files (path, content_type, data, updated_at) VALUES (?,?,?,?)
           ON CONFLICT(path) DO UPDATE SET content_type=excluded.content_type, data=excluded.data, updated_at=excluded.updated_at`,
          [path, contentType, buf, new Date().toISOString()],
        );
        return { data: { path }, error: null };
      } catch (err) {
        return { data: null, error: err instanceof Error ? err : new Error(String(err)) };
      }
    },

    async download(path: string): Promise<{ data: Blob | null; error: Error | null }> {
      try {
        const row = await queryOne<{ content_type: string; data: Uint8Array }>(
          `SELECT content_type, data FROM local_files WHERE path = ?`,
          [path],
        );
        if (!row) return { data: null, error: new Error("Not found") };
        const blob = new Blob([row.data as unknown as BlobPart], { type: row.content_type });
        return { data: blob, error: null };
      } catch (err) {
        return { data: null, error: err instanceof Error ? err : new Error(String(err)) };
      }
    },

    async remove(paths: string[]): Promise<{ data: null; error: Error | null }> {
      try {
        for (const p of paths) await run(`DELETE FROM local_files WHERE path = ?`, [p]);
        return { data: null, error: null };
      } catch (err) {
        return { data: null, error: err instanceof Error ? err : new Error(String(err)) };
      }
    },
  };
}

export const storageShim = {
  from: bucket,
};

// A small subset of the Supabase JS query-builder API, backed by sql.js
// instead of a network call. This exists so every file ported from the
// online app can keep its existing `supabase.from(table).select().eq()...`
// call shape — only the import line changes — instead of hand-rewriting
// every call site to raw SQL. See the plan doc for why this was chosen
// over a full raw-SQL rewrite.
//
// Known limitations (by design, matched to exactly what the ported code
// uses — grep the original call sites before adding anything new here):
//   - No real async/network semantics: sql.js is fully synchronous under
//     the hood; `.then()` just wraps the synchronous result in a resolved
//     Promise so `await supabase.from(...)` keeps working unmodified.
//   - Filters combine with implicit AND only (no call site uses .or()).
//   - `select("a,b,c")` only shapes the JS return value; internally every
//     query still runs `SELECT *` since the whole DB is in memory anyway.
//   - No `.rpc()`, `.textSearch()`, realtime, or `.csv()`.
import { queryAll, transaction, getDb } from "./db";
import { scheduleAutosave } from "./persistence";
import { storageShim } from "./storage-shim";

type Row = Record<string, unknown>;
type Filter = { col: string; op: "eq" | "neq" | "in" | "gte" | "lte" | "gt" | "lt" | "is"; val: unknown };
type MutationKind = "select" | "insert" | "update" | "upsert" | "delete";

// Columns whose SQLite storage is INTEGER 0/1 but whose JS/TS shape is
// boolean (mirrors the online Postgres `boolean` columns).
const BOOLEAN_COLUMNS: Record<string, string[]> = {
  customers: [
    "phone_no_overridden",
    "phone_no_invalid",
    "is_active",
    "is_deleted",
    "removed_from_latest_upload",
  ],
  customer_contacts: ["is_primary", "is_valid"],
  message_templates: ["is_active"],
  upload_snapshots: ["is_deleted"],
  recovery_tracking: ["has_recent_activity", "has_payment_event", "reviewed"],
};

// Columns whose SQLite storage is TEXT (JSON-stringified) but whose JS
// shape is an object/array.
const JSON_COLUMNS: Record<string, string[]> = {
  customers: ["raw_data"],
  upload_snapshots: ["comparison"],
};

function toSqlValue(v: unknown): unknown {
  if (v === undefined) return null;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v !== null && typeof v === "object") return JSON.stringify(v);
  return v;
}

function fromSqlRow(table: string, row: Row): Row {
  const boolCols = BOOLEAN_COLUMNS[table];
  const jsonCols = JSON_COLUMNS[table];
  const out: Row = { ...row };
  if (boolCols) for (const c of boolCols) if (c in out) out[c] = !!out[c];
  if (jsonCols) {
    for (const c of jsonCols) {
      if (out[c] != null && typeof out[c] === "string") {
        try {
          out[c] = JSON.parse(out[c] as string);
        } catch {
          /* leave as-is */
        }
      }
    }
  }
  return out;
}

function projectSelect(row: Row, select: string): Row {
  if (select === "*") return row;
  const cols = select.split(",").map((c) => c.trim()).filter(Boolean);
  const out: Row = {};
  for (const c of cols) out[c] = row[c];
  return out;
}

class QueryBuilder<T = Row, IsSingle extends boolean = false> {
  private table: string;
  private _select = "*";
  private _filters: Filter[] = [];
  private _order: { col: string; ascending: boolean; nullsFirst?: boolean } | null = null;
  private _limit: number | null = null;
  private _range: [number, number] | null = null;
  private _single: "maybeSingle" | "single" | null = null;
  private _op: { kind: MutationKind; payload?: Row | Row[]; opts?: { onConflict?: string } } = {
    kind: "select",
  };

  constructor(table: string) {
    this.table = table;
  }

  select(cols = "*") {
    this._select = cols;
    return this;
  }
  eq(col: string, val: unknown) {
    this._filters.push({ col, op: "eq", val });
    return this;
  }
  neq(col: string, val: unknown) {
    this._filters.push({ col, op: "neq", val });
    return this;
  }
  in(col: string, vals: unknown[]) {
    this._filters.push({ col, op: "in", val: vals });
    return this;
  }
  gte(col: string, val: unknown) {
    this._filters.push({ col, op: "gte", val });
    return this;
  }
  lte(col: string, val: unknown) {
    this._filters.push({ col, op: "lte", val });
    return this;
  }
  gt(col: string, val: unknown) {
    this._filters.push({ col, op: "gt", val });
    return this;
  }
  lt(col: string, val: unknown) {
    this._filters.push({ col, op: "lt", val });
    return this;
  }
  is(col: string, val: unknown) {
    this._filters.push({ col, op: "is", val });
    return this;
  }
  order(col: string, opts?: { ascending?: boolean; nullsFirst?: boolean }) {
    this._order = { col, ascending: opts?.ascending ?? true, nullsFirst: opts?.nullsFirst };
    return this;
  }
  limit(n: number) {
    this._limit = n;
    return this;
  }
  range(from: number, to: number) {
    this._range = [from, to];
    return this;
  }
  maybeSingle(): QueryBuilder<T, true> {
    this._single = "maybeSingle";
    return this as unknown as QueryBuilder<T, true>;
  }
  single(): QueryBuilder<T, true> {
    this._single = "single";
    return this as unknown as QueryBuilder<T, true>;
  }
  insert(payload: Row | Row[]) {
    this._op = { kind: "insert", payload };
    return this;
  }
  update(payload: Row) {
    this._op = { kind: "update", payload };
    return this;
  }
  upsert(payload: Row | Row[], opts?: { onConflict?: string }) {
    this._op = { kind: "upsert", payload, opts };
    return this;
  }
  delete() {
    this._op = { kind: "delete" };
    return this;
  }

  private whereClause(): { sql: string; params: unknown[] } {
    if (!this._filters.length) return { sql: "", params: [] };
    const parts: string[] = [];
    const params: unknown[] = [];
    for (const f of this._filters) {
      if (f.op === "in") {
        const vals = f.val as unknown[];
        if (!vals.length) {
          parts.push("0"); // empty IN() matches nothing
          continue;
        }
        parts.push(`"${f.col}" IN (${vals.map(() => "?").join(",")})`);
        params.push(...vals.map(toSqlValue));
      } else if (f.op === "is") {
        parts.push(f.val === null ? `"${f.col}" IS NULL` : `"${f.col}" IS ?`);
        if (f.val !== null) params.push(toSqlValue(f.val));
      } else {
        const opMap = { eq: "=", neq: "!=", gte: ">=", lte: "<=", gt: ">", lt: "<" } as const;
        parts.push(`"${f.col}" ${opMap[f.op]} ?`);
        params.push(toSqlValue(f.val));
      }
    }
    return { sql: ` WHERE ${parts.join(" AND ")}`, params };
  }

  private async runMutation(): Promise<Row[]> {
    const { sql: whereSql, params: whereParams } = this.whereClause();

    if (this._op.kind === "delete") {
      const sql = `DELETE FROM "${this.table}"${whereSql} RETURNING *`;
      const rows = await queryAll<Row>(sql, whereParams);
      scheduleAutosave(await getDb());
      return rows.map((r) => fromSqlRow(this.table, r));
    }

    if (this._op.kind === "update") {
      const payload = this._op.payload as Row;
      const cols = Object.keys(payload);
      const setSql = cols.map((c) => `"${c}" = ?`).join(", ");
      const setParams = cols.map((c) => toSqlValue(payload[c]));
      const sql = `UPDATE "${this.table}" SET ${setSql}${whereSql} RETURNING *`;
      const rows = await queryAll<Row>(sql, [...setParams, ...whereParams]);
      scheduleAutosave(await getDb());
      return rows.map((r) => fromSqlRow(this.table, r));
    }

    // insert / upsert
    const rowsIn = Array.isArray(this._op.payload) ? this._op.payload : [this._op.payload as Row];
    const out: Row[] = [];
    await transaction(async () => {
      for (const row of rowsIn) {
        const cols = Object.keys(row);
        const placeholders = cols.map(() => "?").join(", ");
        const colSql = cols.map((c) => `"${c}"`).join(", ");
        let sql = `INSERT INTO "${this.table}" (${colSql}) VALUES (${placeholders})`;
        if (this._op.kind === "upsert") {
          const conflictCol = this._op.opts?.onConflict ?? "id";
          const updateSql = cols
            .filter((c) => c !== conflictCol)
            .map((c) => `"${c}" = excluded."${c}"`)
            .join(", ");
          sql += ` ON CONFLICT("${conflictCol}") DO UPDATE SET ${updateSql}`;
        }
        sql += " RETURNING *";
        const params = cols.map((c) => toSqlValue(row[c]));
        const rows = await queryAll<Row>(sql, params);
        out.push(...rows);
      }
    });
    return out.map((r) => fromSqlRow(this.table, r));
  }

  private async runSelect(): Promise<Row[]> {
    const { sql: whereSql, params } = this.whereClause();
    let sql = `SELECT * FROM "${this.table}"${whereSql}`;
    if (this._order) {
      sql += ` ORDER BY "${this._order.col}" ${this._order.ascending ? "ASC" : "DESC"}`;
      if (this._order.nullsFirst === false) sql += " NULLS LAST";
    }
    if (this._range) {
      const [from, to] = this._range;
      sql += ` LIMIT ${to - from + 1} OFFSET ${from}`;
    } else if (this._limit != null) {
      sql += ` LIMIT ${this._limit}`;
    }
    const rows = await queryAll<Row>(sql, params);
    return rows.map((r) => fromSqlRow(this.table, r));
  }

  private async execute(): Promise<{ data: T | T[] | null; error: Error | null; count?: number }> {
    try {
      const rows = this._op.kind === "select" ? await this.runSelect() : await this.runMutation();
      const projected = rows.map((r) => projectSelect(r, this._select)) as unknown as T[];
      if (this._single === "maybeSingle" || this._single === "single") {
        return { data: (projected[0] as T) ?? null, error: null };
      }
      return { data: projected, error: null, count: projected.length };
    } catch (err) {
      return { data: null, error: err instanceof Error ? err : new Error(String(err)) };
    }
  }

  // Thenable — makes `await supabase.from(...)...` and `.then(cb)` both work.
  // The result shape narrows to a single row (or null) once .single()/
  // .maybeSingle() has been chained, matching real Supabase's typing so
  // call sites don't need casts to read e.g. `data.id` after `.single()`.
  then<R>(
    onFulfilled: (v: {
      data: (IsSingle extends true ? T : T[]) | null;
      error: Error | null;
      count?: number;
    }) => R,
  ): Promise<R> {
    return this.execute().then(
      (v) => onFulfilled(v as unknown as Parameters<typeof onFulfilled>[0]),
    );
  }
}

export const localdb = {
  from<T = Row>(table: string) {
    return new QueryBuilder<T, false>(table);
  },
  storage: storageShim,
};

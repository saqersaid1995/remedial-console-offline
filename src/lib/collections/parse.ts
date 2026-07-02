import Papa from "papaparse";
import * as XLSX from "xlsx";

export interface ParsedRow {
  loan_no: string;
  branch: string | null;
  loan_amount: number | null;
  total_outstanding: number | null;
  product: string | null;
  phone_no: string | null;
  borrower_name: string | null;
  nb_loans: number | null;
  total_past_due: number | null;
  pdays: number | null;
  payment_mode: string | null;
  loan_status: string | null;
  last_event_date: string | null;
  last_event_note: string | null;
  raw_data: Record<string, unknown>;
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(String(v).replace(/,/g, "").trim());
  return isNaN(n) ? null : n;
};

// "99476707   MOHAMMED BIN SALIM AL WADHAHI__1" → {phone, name, nb}
function splitBorrower(raw: string) {
  const s = String(raw || "").trim();
  if (!s) return { phone_no: null, borrower_name: null, nb_loans: null };
  const m = s.match(/^(\S+)\s+(.*?)__(\d+)\s*$/);
  if (m) return { phone_no: m[1], borrower_name: m[2].trim(), nb_loans: Number(m[3]) };
  // fallback
  const parts = s.split(/\s+/);
  return { phone_no: parts[0] || null, borrower_name: parts.slice(1).join(" ") || null, nb_loans: null };
}

// "Cheque / Special Mentioned"
function splitPayLoanStatus(raw: string) {
  const s = String(raw || "").trim();
  const i = s.indexOf("/");
  if (i === -1) return { payment_mode: s || null, loan_status: null };
  return { payment_mode: s.slice(0, i).trim() || null, loan_status: s.slice(i + 1).trim() || null };
}

// "(14/04/2026) : note text"
function splitEventDate(raw: string) {
  const s = String(raw || "").trim();
  const m = s.match(/^\((\d{1,2})\/(\d{1,2})\/(\d{4})\)\s*:?\s*([\s\S]*)$/);
  if (!m) return { last_event_date: null, last_event_note: s || null };
  const [, d, mo, y] = m;
  const iso = `${y}-${mo.padStart(2, "0")}-${d.padStart(2, "0")}`;
  return { last_event_date: iso, last_event_note: m[4].trim() || null };
}

function rowFromRecord(rec: Record<string, unknown>): ParsedRow | null {
  const loan_no = String(rec["LOAN_NO"] ?? "").trim();
  if (!loan_no) return null;
  // Skip junk HTML fragments that appear in the bank export (e.g. </body>, </html>, <table>)
  if (/^<\/?[a-zA-Z][^>]*>$/.test(loan_no)) return null;
  if (!/[A-Za-z0-9]/.test(loan_no)) return null;
  const borrower = splitBorrower(String(rec["PHONE_NO / BORROWER_NAME / NB_LOANS"] ?? ""));
  const pls = splitPayLoanStatus(String(rec["PAYMENT_MODE / LOAN_STATUS"] ?? ""));
  const ev = splitEventDate(String(rec["EVENT_DATE / LAST_LOAN_EVENT"] ?? ""));
  return {
    loan_no,
    branch: String(rec["BRANCH"] ?? "").trim() || null,
    loan_amount: num(rec["LOAN_AMOUNT"]),
    total_outstanding: num(rec["TOTAL_OUTSTANDING"]),
    product: String(rec["PRODUCT"] ?? "").trim() || null,
    ...borrower,
    total_past_due: num(rec["TOTAL_PAST_DUE"]),
    pdays: num(rec["PDAYS"]) as number | null,
    ...pls,
    ...ev,
    raw_data: rec,
  };
}

export async function parseFile(file: File): Promise<ParsedRow[]> {
  const ext = file.name.split(".").pop()?.toLowerCase();
  let records: Record<string, unknown>[] = [];
  if (ext === "xlsx" || ext === "xls") {
    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf, { type: "array" });
    const ws = wb.Sheets[wb.SheetNames[0]];
    records = XLSX.utils.sheet_to_json(ws, { defval: "" });
  } else {
    const text = await file.text();
    const res = Papa.parse<Record<string, unknown>>(text, { header: true, skipEmptyLines: true });
    records = res.data;
  }
  return records.map(rowFromRecord).filter((r): r is ParsedRow => r !== null);
}

export function priorityFor(row: { pdays: number | null; total_past_due: number | null; loan_status: string | null }): "high" | "medium" | "low" {
  const p = row.pdays ?? 0;
  const amt = row.total_past_due ?? 0;
  const status = (row.loan_status ?? "").toLowerCase();
  if (status.includes("loss") || status.includes("doubtful") || p > 90 || amt > 30000) return "high";
  if (p > 30 || amt > 10000 || status.includes("special")) return "medium";
  return "low";
}

export function agingBucket(pdays: number | null): string {
  const p = pdays ?? 0;
  if (p <= 30) return "1-30 Days";
  if (p <= 60) return "31-60 Days";
  if (p <= 90) return "61-90 Days";
  if (p <= 180) return "91-180 Days";
  return "180+ Days";
}

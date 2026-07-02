// Variable substitution + phone normalization for WhatsApp messaging

export interface CustomerContext {
  borrower_name: string | null;
  loan_no: string;
  phone_no: string | null;
  total_past_due: number | null;
  total_outstanding: number | null;
  pdays: number | null;
  loan_status: string | null;
  branch: string | null;
}

export interface RenderOptions {
  deadline?: string; // dd/mm/yyyy
  deadline_days?: number;
  officer_name?: string;
  bank_name?: string;
}

const fmtAmt = (n: number | null) =>
  n == null ? "—" : n.toLocaleString("en-US", { minimumFractionDigits: 3, maximumFractionDigits: 3 });

// Calculates deadline counting only working days (excluding Friday & Saturday).
// Today counts as day 1 if it is a working day.
export function defaultDeadline(days = 3): string {
  const d = new Date();
  let count = 0;
  // Guard against invalid input
  const target = Math.max(1, Math.floor(days));
  while (count < target) {
    const dow = d.getDay(); // 0=Sun..5=Fri,6=Sat
    const isWeekend = dow === 5 || dow === 6;
    if (!isWeekend) {
      count++;
      if (count >= target) break;
    }
    d.setDate(d.getDate() + 1);
  }
  return d.toLocaleDateString("en-GB");
}

export const SUPPORTED_VARS = [
  "customer_name",
  "loan_number",
  "mobile_number",
  "phone",
  "past_due_amount",
  "outstanding_amount",
  "days_past_due",
  "pdays",
  "deadline_date",
  "deadline_days",
  "officer_name",
  "bank_name",
  "branch",
  "loan_status",
  "payment_mode",
  "today_date",
  "agreed_payment_date",
  "promised_amount",
  "paid_amount",
  "remaining_amount",
  "contacted_person",
  "contacted_phone_number",
  "notes",
] as const;

export interface NoteVarsExtras {
  agreed_payment_date?: string | null;
  promised_amount?: number | string | null;
  paid_amount?: number | string | null;
  remaining_amount?: number | string | null;
  contacted_person?: string | null;
  contacted_phone_number?: string | null;
  notes?: string | null;
  payment_mode?: string | null;
}

const fmtNum = (n: number | string | null | undefined) => {
  if (n == null || n === "") return "—";
  const v = typeof n === "string" ? Number(n) : n;
  if (typeof v !== "number" || isNaN(v)) return String(n);
  return v.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 3 });
};

export function buildVars(
  c: CustomerContext & { payment_mode?: string | null },
  opts: RenderOptions & NoteVarsExtras = {},
): Record<string, string> {
  const bank = opts.bank_name ?? "Development Bank";
  const officer = opts.officer_name ?? "Officer";
  const deadline = opts.deadline ?? defaultDeadline(opts.deadline_days ?? 3);
  const today = new Date().toLocaleDateString("en-GB");
  return {
    customer_name: c.borrower_name ?? "Customer",
    loan_number: c.loan_no,
    mobile_number: c.phone_no ?? "—",
    phone: c.phone_no ?? "—",
    past_due_amount: fmtAmt(c.total_past_due),
    outstanding_amount: fmtAmt(c.total_outstanding),
    days_past_due: String(c.pdays ?? "—"),
    pdays: String(c.pdays ?? "—"),
    loan_status: c.loan_status ?? "—",
    branch: c.branch ?? "—",
    payment_mode: opts.payment_mode ?? c.payment_mode ?? "—",
    deadline_date: deadline,
    deadline_days: String(opts.deadline_days ?? 3),
    officer_name: officer,
    bank_name: bank,
    today_date: today,
    agreed_payment_date: opts.agreed_payment_date || "—",
    promised_amount: fmtNum(opts.promised_amount ?? null),
    paid_amount: fmtNum(opts.paid_amount ?? null),
    remaining_amount: fmtNum(opts.remaining_amount ?? null),
    contacted_person: opts.contacted_person || "—",
    contacted_phone_number: opts.contacted_phone_number || "—",
    notes: opts.notes ?? "",
  };
}

export function renderTemplate(body: string, vars: Record<string, string>): string {
  return body.replace(/\{\{\s*([a-zA-Z_]+)\s*\}\}/g, (_m, k) => vars[k] ?? `{{${k}}}`);
}

export function findUnknownVars(body: string): string[] {
  const used = new Set<string>();
  const re = /\{\{\s*([a-zA-Z_]+)\s*\}\}/g;
  let m;
  while ((m = re.exec(body))) used.add(m[1]);
  const supported = new Set<string>(SUPPORTED_VARS);
  return [...used].filter((v) => !supported.has(v));
}

// Normalize a phone to international digits-only. Default country = Oman (968).
export function normalizePhone(raw: string | null | undefined): { valid: boolean; e164: string | null; display: string } {
  if (!raw) return { valid: false, e164: null, display: "" };
  let s = String(raw).replace(/[^\d+]/g, "");
  if (s.startsWith("+")) s = s.slice(1);
  // strip leading 00 international prefix
  if (s.startsWith("00")) s = s.slice(2);
  // strip leading single zero (local)
  if (s.startsWith("0")) s = s.replace(/^0+/, "");
  // 8-digit local → prepend Oman
  if (s.length === 8) s = "968" + s;
  // basic validity check: 8–15 digits after country code
  const valid = /^\d{10,15}$/.test(s);
  return { valid, e164: valid ? s : null, display: valid ? `+${s}` : raw ?? "" };
}

export function whatsappUrl(phone: string | null | undefined, message?: string): string | null {
  const n = normalizePhone(phone);
  if (!n.valid || !n.e164) return null;
  const base = `https://web.whatsapp.com/send?phone=${n.e164}`;
  // encodeURIComponent handles Arabic, English, emoji, and newlines correctly.
  return message && message.length > 0 ? `${base}&text=${encodeURIComponent(message)}` : base;
}

// Copy both the message body and the phone number to the clipboard as a
// fallback when WhatsApp Web cannot be opened (popup blocked, network
// restricted, etc.). Returns true on success.
export async function copyMessageAndPhone(
  phone: string | null | undefined,
  message?: string,
): Promise<boolean> {
  const n = normalizePhone(phone);
  const phoneStr = n.valid && n.e164 ? `+${n.e164}` : (phone ?? "");
  const payload = message && message.length > 0
    ? `${message}\n\nPhone: ${phoneStr}`
    : `Phone: ${phoneStr}`;
  try {
    await navigator.clipboard.writeText(payload);
    return true;
  } catch {
    return false;
  }
}

// Sample customer used for template preview
export const SAMPLE_CUSTOMER: CustomerContext = {
  borrower_name: "Ahmed Al Habsi",
  loan_no: "L-100482",
  phone_no: "99887766",
  total_past_due: 1250.5,
  total_outstanding: 18420.75,
  pdays: 47,
  loan_status: "Special Mentioned",
  branch: "Muscat Main",
};

export const CATEGORIES = [
  { value: "friendly_reminder", label: "Friendly Reminder" },
  { value: "second_reminder", label: "Second Reminder" },
  { value: "final_reminder", label: "Final Reminder" },
  { value: "settlement", label: "Settlement Discussion" },
  { value: "restructuring", label: "Restructuring Discussion" },
  { value: "custom", label: "Custom" },
] as const;

// ---------- Note / Event templates ----------

export const NOTE_OUTCOMES = [
  "No Answer",
  "Customer Promised Payment",
  "Paid",
  "Partial Payment",
  "Reschedule Requested",
  "Requires Visit",
  "Legal Action Required",
  "Wrong Number",
  "Contacted Guarantor",
  "Contacted Secondary Number",
  "Other",
] as const;

export type NoteOutcome = (typeof NOTE_OUTCOMES)[number];

// Default Note/Event templates seeded per-user on first visit.
export const DEFAULT_NOTE_TEMPLATES: Record<NoteOutcome, { name: string; body: string }> = {
  "No Answer": {
    name: "No Answer",
    body: "Attempted to contact customer on {{today_date}}, but there was no answer.",
  },
  "Customer Promised Payment": {
    name: "Customer Promised Payment",
    body: "Customer promised to pay {{promised_amount}} OMR on {{agreed_payment_date}}.",
  },
  Paid: {
    name: "Paid",
    body: "Customer paid {{paid_amount}} OMR on {{today_date}}.",
  },
  "Partial Payment": {
    name: "Partial Payment",
    body: "Customer paid {{paid_amount}} OMR. Remaining {{remaining_amount}} OMR to be paid by {{agreed_payment_date}}.",
  },
  "Reschedule Requested": {
    name: "Reschedule Requested",
    body: "Customer requested to reschedule the payment to {{agreed_payment_date}}.",
  },
  "Requires Visit": {
    name: "Requires Visit",
    body: "A site visit is required. Scheduled for {{agreed_payment_date}}.",
  },
  "Legal Action Required": {
    name: "Legal Action Required",
    body: "Account escalated for legal action on {{today_date}}.",
  },
  "Wrong Number": {
    name: "Wrong Number",
    body: "Number {{phone}} is not the customer. Marked as invalid on {{today_date}}.",
  },
  "Contacted Guarantor": {
    name: "Contacted Guarantor",
    body: "Contacted guarantor {{contacted_person}} on {{contacted_phone_number}} ({{today_date}}).",
  },
  "Contacted Secondary Number": {
    name: "Contacted Secondary Number",
    body: "Contacted {{contacted_person}} on secondary number {{contacted_phone_number}} ({{today_date}}).",
  },
  Other: {
    name: "Other",
    body: "Communication logged on {{today_date}}.",
  },
};


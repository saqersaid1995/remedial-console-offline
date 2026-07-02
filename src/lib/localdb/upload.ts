import { getDb, queryAll, transaction } from "./db";
import type { ParsedRow } from "@/lib/collections/parse";

// Replaces src/lib/collections/upload.functions.ts (a createServerFn calling
// supabaseAdmin). Same diff/upsert/recovery-tracking logic, now a plain
// local function operating synchronously on sql.js. Officer-scoping is
// dropped throughout (single-user install) — "activity in the last 30
// days" applies to any activity, not a particular officer's.
//
// Recovery-status string constants are kept byte-for-byte identical to the
// online app ("Recovered - Counted for Officer" etc.) even though "for
// Officer" no longer quite fits, because src/routes/recovered.tsx's
// toBucket() matches on these exact strings — renaming here without also
// updating that match would silently break bucket classification.

export type UploadResult = {
  rows: number;
  new_count: number;
  updated_count: number;
  removed_count: number;
};

type Existing = {
  loan_no: string;
  is_active: number;
  phone_no: string | null;
  phone_no_overridden: number;
  phone_no_original: string | null;
  borrower_name: string | null;
  branch: string | null;
  total_past_due: number | null;
  total_outstanding: number | null;
  pdays: number | null;
  payment_mode: string | null;
};

const STATUS = {
  countedForOfficer: "Recovered - Counted for Officer",
  notCountedForOfficer: "Recovered - Not Counted for Officer",
  pendingPosting: "Pending Posting",
  excluded120: "Excluded - 120+ Days",
} as const;

export async function processCustomerUpload(input: {
  filename: string;
  rows: ParsedRow[];
}): Promise<UploadResult> {
  const rows = input.rows;
  if (!rows.length) throw new Error("No valid rows found in file");
  const loanNos = Array.from(new Set(rows.map((r) => r.loan_no)));
  const nowIso = new Date().toISOString();

  const prevRows = await queryAll<Existing>(
    `SELECT loan_no,is_active,phone_no,phone_no_overridden,phone_no_original,borrower_name,branch,total_past_due,total_outstanding,pdays,payment_mode
     FROM customers WHERE is_deleted = 0`,
  );
  const prev = new Map(prevRows.map((r) => [r.loan_no, r]));
  const currentLoans = new Set(loanNos);

  const new_count = rows.filter((r) => !prev.has(r.loan_no)).length;
  const updated_count = rows.length - new_count;
  const removed: string[] = [];
  prev.forEach((v, k) => {
    if (v.is_active && !currentLoans.has(k)) removed.push(k);
  });

  const totalsPastDue = rows.reduce((s, r) => s + (r.total_past_due ?? 0), 0);
  const totalsOutstanding = rows.reduce((s, r) => s + (r.total_outstanding ?? 0), 0);

  const snapId = crypto.randomUUID();
  const comparison = JSON.stringify({
    new_count,
    updated_count,
    removed_count: removed.length,
    paid_count: removed.length,
    increased_count: 0,
    decreased_count: 0,
  });

  // ---- Snapshot + customers upsert (one transaction) ----
  await transaction(async () => {
    const d = await getDb();

    d.run(
      `INSERT INTO upload_snapshots (id, filename, uploaded_at, row_count, total_past_due, total_outstanding, comparison)
       VALUES (?,?,?,?,?,?,?)`,
      [snapId, input.filename, nowIso, rows.length, totalsPastDue, totalsOutstanding, comparison],
    );

    const snapStmt = d.prepare(
      `INSERT INTO snapshot_rows (snapshot_id, loan_no, total_past_due, total_outstanding, pdays, loan_status)
       VALUES (?,?,?,?,?,?)`,
    );
    for (const r of rows) {
      snapStmt.run([snapId, r.loan_no, r.total_past_due, r.total_outstanding, r.pdays, r.loan_status]);
    }
    snapStmt.free();

    const upsertStmt = d.prepare(`
      INSERT INTO customers (
        loan_no, branch, loan_amount, total_outstanding, product, phone_no, phone_no_original,
        phone_no_overridden, borrower_name, nb_loans, total_past_due, pdays, payment_mode, loan_status,
        last_event_date, last_event_note, raw_data, upload_id, source_file_name, imported_at,
        is_active, is_deleted, deleted_at, deleted_by, removed_from_latest_upload, updated_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(loan_no) DO UPDATE SET
        branch=excluded.branch, loan_amount=excluded.loan_amount, total_outstanding=excluded.total_outstanding,
        product=excluded.product, phone_no=excluded.phone_no, phone_no_original=excluded.phone_no_original,
        phone_no_overridden=excluded.phone_no_overridden, borrower_name=excluded.borrower_name,
        nb_loans=excluded.nb_loans, total_past_due=excluded.total_past_due, pdays=excluded.pdays,
        payment_mode=excluded.payment_mode, loan_status=excluded.loan_status, last_event_date=excluded.last_event_date,
        last_event_note=excluded.last_event_note, raw_data=excluded.raw_data, upload_id=excluded.upload_id,
        source_file_name=excluded.source_file_name, imported_at=excluded.imported_at, is_active=excluded.is_active,
        is_deleted=excluded.is_deleted, deleted_at=excluded.deleted_at, deleted_by=excluded.deleted_by,
        removed_from_latest_upload=excluded.removed_from_latest_upload, updated_at=excluded.updated_at
    `);
    // Columns not listed here (collection_status, priority, last_outcome,
    // last_contact_at, agreed_payment_date, phone_no_invalid, ...) keep
    // their existing value on update / schema DEFAULT on first insert —
    // matches the online app, which never touched those on upload either.
    for (const r of rows) {
      const existing = prev.get(r.loan_no);
      let phone_no: string | null;
      let phone_no_overridden: number;
      let phone_no_original: string | null;
      if (existing?.phone_no_overridden) {
        phone_no = existing.phone_no;
        phone_no_overridden = 1;
        phone_no_original = existing.phone_no_original ?? r.phone_no;
      } else {
        phone_no = r.phone_no;
        phone_no_overridden = 0;
        phone_no_original = existing?.phone_no_original ?? r.phone_no;
      }
      upsertStmt.run([
        r.loan_no, r.branch, r.loan_amount, r.total_outstanding, r.product, phone_no, phone_no_original,
        phone_no_overridden, r.borrower_name, r.nb_loans, r.total_past_due, r.pdays, r.payment_mode, r.loan_status,
        r.last_event_date, r.last_event_note, JSON.stringify(r.raw_data ?? {}), snapId, input.filename, nowIso,
        1, 0, null, null, 0, nowIso,
      ]);
    }
    upsertStmt.free();

    if (removed.length) {
      const placeholders = removed.map(() => "?").join(",");
      d.run(
        `UPDATE customers SET is_active = 0, removed_from_latest_upload = 1, updated_at = ? WHERE loan_no IN (${placeholders})`,
        [nowIso, ...removed],
      );
    }
  });

  // ---- Recovery tracking pass (separate transaction, reads the just-committed state) ----
  const rowByLoan = new Map(rows.map((r) => [r.loan_no, r] as const));
  const candidateLoans = prevRows.filter((p) => p.is_active).map((p) => p.loan_no);

  const recentActivityByLoan = new Map<string, string>();
  if (candidateLoans.length) {
    const since30 = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const placeholders = candidateLoans.map(() => "?").join(",");
    const acts = await queryAll<{ loan_no: string; last_act: string }>(
      `SELECT loan_no, MAX(created_at) as last_act FROM activities
       WHERE loan_no IN (${placeholders}) AND created_at >= ?
       GROUP BY loan_no`,
      [...candidateLoans, since30],
    );
    acts.forEach((a) => recentActivityByLoan.set(a.loan_no, a.last_act));
  }

  const recoveryDate = nowIso;
  const recoveryDateMs = Date.now();
  type RecoveryRow = {
    loan_number: string;
    customer_name: string | null;
    branch: string | null;
    previous_past_due: number;
    current_past_due: number;
    previous_outstanding: number | null;
    recovered_amount: number;
    pdays_before: number;
    pdays_after: number | null;
    recovery_type: string;
    recovery_status: string;
    reason: string;
    last_activity_date: string | null;
    activity_age_days: number | null;
    has_recent_activity: number;
    payment_mode: string | null;
  };
  const recoveries: RecoveryRow[] = [];

  prevRows.forEach((p) => {
    if (!p.is_active) return;
    const cur = rowByLoan.get(p.loan_no);
    const loanDisappeared = !currentLoans.has(p.loan_no);
    const previousPastDue = p.total_past_due ?? 0;
    const currentPastDue = cur?.total_past_due ?? 0;
    const pdaysBefore = p.pdays ?? 0;
    const pdaysAfter = cur?.pdays ?? null;
    const pastDueReduced = !loanDisappeared && previousPastDue > 0 && currentPastDue < previousPastDue;

    const lastActIso = recentActivityByLoan.get(p.loan_no) ?? null;
    const hasRecentActivity = !!lastActIso;
    const activityAgeDays = lastActIso
      ? Math.max(0, Math.floor((recoveryDateMs - new Date(lastActIso).getTime()) / 86_400_000))
      : null;

    let status: string;
    let recoveryType: string;
    let recoveredAmount: number;
    let reason: string;

    if (pdaysBefore === 0 && (loanDisappeared || pastDueReduced)) {
      status = STATUS.pendingPosting;
      recoveryType = "Not Applicable";
      recoveredAmount = 0;
      reason = "PDays was 0 - pending posting";
    } else if (loanDisappeared && pdaysBefore >= 120) {
      status = STATUS.excluded120;
      recoveryType = "Not Applicable";
      recoveredAmount = 0;
      reason = "PDays was 120+ - excluded";
    } else if (previousPastDue > 0 && pdaysBefore > 0 && pdaysBefore < 120 && loanDisappeared) {
      recoveryType = "Fully Recovered";
      recoveredAmount = previousPastDue;
      if (hasRecentActivity) {
        status = STATUS.countedForOfficer;
        reason = "Loan disappeared from report and recent activity exists";
      } else {
        status = STATUS.notCountedForOfficer;
        reason = "Loan disappeared from report but no recent activity within 30 days";
      }
    } else if (previousPastDue > 0 && pdaysBefore > 0 && pdaysBefore < 120 && pastDueReduced) {
      recoveryType = "Past Due Reduced";
      recoveredAmount = previousPastDue - currentPastDue;
      if (hasRecentActivity) {
        status = STATUS.countedForOfficer;
        reason = "Past Due decreased and recent activity exists";
      } else {
        status = STATUS.notCountedForOfficer;
        reason = "Past Due decreased but no recent activity within 30 days";
      }
    } else {
      return; // nothing meaningful changed — no noise row
    }

    recoveries.push({
      loan_number: p.loan_no,
      customer_name: p.borrower_name,
      branch: p.branch,
      previous_past_due: previousPastDue,
      current_past_due: loanDisappeared ? 0 : currentPastDue,
      previous_outstanding: p.total_outstanding,
      recovered_amount: recoveredAmount,
      pdays_before: pdaysBefore,
      pdays_after: pdaysAfter,
      recovery_type: recoveryType,
      recovery_status: status,
      reason,
      last_activity_date: lastActIso,
      activity_age_days: activityAgeDays,
      has_recent_activity: hasRecentActivity ? 1 : 0,
      payment_mode: cur?.payment_mode ?? p.payment_mode,
    });
  });

  if (recoveries.length) {
    await transaction(async () => {
      const d = await getDb();
      const stmt = d.prepare(`
        INSERT INTO recovery_tracking (
          id, loan_number, customer_name, branch, previous_past_due, current_past_due, previous_outstanding,
          recovered_amount, pdays_before, pdays_after, recovery_type, recovery_status, reason,
          last_activity_date, activity_age_days, has_recent_activity, has_payment_event, payment_mode,
          recovery_date, upload_id
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      `);
      for (const r of recoveries) {
        stmt.run([
          crypto.randomUUID(), r.loan_number, r.customer_name, r.branch, r.previous_past_due, r.current_past_due,
          r.previous_outstanding, r.recovered_amount, r.pdays_before, r.pdays_after, r.recovery_type,
          r.recovery_status, r.reason, r.last_activity_date, r.activity_age_days, r.has_recent_activity,
          r.has_recent_activity, r.payment_mode, recoveryDate, snapId,
        ]);
      }
      stmt.free();
    });
  }

  return { rows: rows.length, new_count, updated_count, removed_count: removed.length };
}

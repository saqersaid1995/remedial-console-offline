import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";

const DASH_STATE_KEY = "dashboard-state-v1";
type DashState = {
  followTab?: "missed" | "stale" | "never";
  p2pQuick?: "overdue" | "today" | "next7" | "month" | "all";
  scrollY?: number;
  followScroll?: number;
  p2pScroll?: number;
  nplScroll?: number;
};
function loadDash(): DashState {
  if (typeof window === "undefined") return {};
  try {
    const raw = sessionStorage.getItem(DASH_STATE_KEY);
    return raw ? (JSON.parse(raw) as DashState) : {};
  } catch {
    return {};
  }
}
function patchDash(patch: Partial<DashState>) {
  if (typeof window === "undefined") return;
  try {
    const cur = loadDash();
    sessionStorage.setItem(DASH_STATE_KEY, JSON.stringify({ ...cur, ...patch }));
  } catch {
    /* ignore */
  }
}
function useLastVisitedLoan() {
  if (typeof window === "undefined") return null;
  try { return sessionStorage.getItem("last-visited-loan"); } catch { return null; }
}


import { useQuery } from "@tanstack/react-query";
import { Card } from "@/components/ui/card";
import { PageHeader, PageBody } from "@/components/page-shell";
import { useCustomers, useSnapshots } from "@/lib/collections/queries";
import { fmtOMR, fmtInt, fmtDate, fmtDateTime } from "@/lib/collections/format";
import { Upload, CalendarCheck, CalendarClock, CalendarX, AlertTriangle, ShieldAlert, ShieldOff, PhoneCall, Wallet, BellOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { localdb as supabase } from "@/lib/localdb/supabase-shim";

export const Route = createFileRoute("/")({
  component: Dashboard,
});

function Kpi({ label, value, sub, icon: Icon, accent }: { label: string; value: string; sub?: string; icon: React.ElementType; accent?: string }) {
  return (
    <Card className="p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs uppercase tracking-wide text-muted-foreground">{label}</div>
          <div className="mt-2 text-2xl font-semibold tracking-tight truncate">{value}</div>
          {sub && <div className="text-xs text-muted-foreground mt-1">{sub}</div>}
        </div>
        <div className={`size-10 rounded-md grid place-items-center ${accent ?? "bg-primary/10 text-primary"}`}>
          <Icon className="size-5" />
        </div>
      </div>
    </Card>
  );
}

function Dashboard() {
  const customers = useCustomers();
  const snapshots = useSnapshots();
  const { data: acts = [] } = usePromiseToPay();

  const rows = customers.data ?? [];
  const todayStr = new Date().toISOString().slice(0, 10);

  // Persist & restore window scroll across navigations
  const initialDash = useRef<DashState>(loadDash());
  const restored = useRef(false);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onScroll = () => patchDash({ scrollY: window.scrollY });
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  useEffect(() => {
    if (restored.current) return;
    if (customers.isLoading) return;
    const y = initialDash.current.scrollY ?? 0;
    if (y > 0) requestAnimationFrame(() => window.scrollTo(0, y));
    restored.current = true;
  }, [customers.isLoading]);

  const summary = useMemo(() => {
    const active = rows.filter((r) => r.is_active);
    const custMap = new Map(active.map((c) => [c.loan_no, c]));

    // Latest promise per loan (Customer Promised / Partial / Reschedule)
    const seen = new Map<string, { agreed: string; outcome: string }>();
    const latestOutcome = new Map<string, string>();
    for (const a of acts) {
      if (!latestOutcome.has(a.loan_no) && a.outcome) latestOutcome.set(a.loan_no, a.outcome);
      if (seen.has(a.loan_no)) continue;
      if (!a.agreed_payment_date) continue;
      if (!a.outcome || !PROMISE_OUTCOMES.test(a.outcome)) continue;
      if (!custMap.has(a.loan_no)) continue;
      seen.set(a.loan_no, { agreed: a.agreed_payment_date, outcome: a.outcome });
    }

    let dueToday = 0, overduePromises = 0, broken = 0;
    seen.forEach((p, loan_no) => {
      const latest = latestOutcome.get(loan_no) ?? p.outcome;
      const paid = PAID_RE.test(latest);
      if (paid) return;
      if (p.agreed === todayStr) dueToday += 1;
      if (p.agreed < todayStr) {
        overduePromises += 1;
        if (BROKEN_RE.test(latest)) broken += 1;
      }
    });

    // Loans near classification (Adjusted PDays 60-89)
    const nearClassification = active.filter((r) => {
      const adj = (r.pdays ?? 0) + 7;
      return adj >= 60 && adj < 90;
    }).length;

    // Collection activity today (any activity row created today)
    const activityToday = acts.filter((a) => a.created_at.slice(0, 10) === todayStr).length;

    return { dueToday, overduePromises, broken, nearClassification, activityToday };
  }, [rows, acts, todayStr]);

  const latest = snapshots.data?.[0];

  return (
    <>
      <PageHeader
        title="Remedial Work Queue"
        subtitle={latest ? `Latest upload: ${latest.filename} · ${fmtDate(latest.uploaded_at)}` : "No data uploaded yet"}
        actions={
          <Button asChild>
            <Link to="/upload"><Upload className="size-4" /> Upload daily file</Link>
          </Button>
        }
      />
      <PageBody>
        {!customers.data?.length ? (
          <Card className="p-10 text-center">
            <Upload className="size-10 mx-auto text-muted-foreground" />
            <h2 className="mt-4 font-semibold">No overdue data yet</h2>
            <p className="text-sm text-muted-foreground mt-1">Upload your daily overdue loan report to get started.</p>
            <Button asChild className="mt-4"><Link to="/upload">Go to Upload</Link></Button>
          </Card>
        ) : (
          <>

            <PromiseToPaySection rows={rows} />
            <NplRiskSection rows={rows} />
            <NoFollowUpSection rows={rows} />
          </>
        )}
      </PageBody>
    </>
  );
}

const PROMISE_OUTCOMES = /promised|partial|reschedul/i;
const PAID_RE = /paid/i;
const BROKEN_RE = /broken|failed|no.?pay|no.?response/i;



// ---------------- NPL Risk ----------------
function NplRiskSection({ rows }: { rows: import("@/lib/collections/queries").Customer[] }) {
  const lastVisitedLoan = useLastVisitedLoan();

  const active = rows.filter((r) => r.is_active);
  const withAdj = active
    .map((r) => {
      const pd = r.pdays ?? 0;
      const adj = pd + 7;
      return { ...r, _adj: adj, _remaining: 90 - adj };
    });
  const near = withAdj.filter((r) => r._adj >= 60 && r._adj < 90).sort((a, b) => a._remaining - b._remaining);
  const classified = withAdj.filter((r) => r._adj >= 90);
  const nearPast = near.reduce((s, r) => s + (r.total_past_due ?? 0), 0);
  const nearOut = near.reduce((s, r) => s + (r.total_outstanding ?? 0), 0);
  const clsPast = classified.reduce((s, r) => s + (r.total_past_due ?? 0), 0);
  const clsOut = classified.reduce((s, r) => s + (r.total_outstanding ?? 0), 0);

  return (
    <section className="space-y-3">
      <div className="flex items-center gap-2">
        <ShieldAlert className="size-4 text-warning" />
        <h2 className="text-base font-semibold">NPL Classification Risk</h2>
        <span className="text-xs text-muted-foreground">Adjusted PDays = Reported PDays + 7. Classification at 90.</span>
      </div>

      <Card className="p-0 overflow-hidden">
        <div className="p-4 border-b">
          <h3 className="text-sm font-semibold">Loans Near Classification</h3>
          <p className="text-xs text-muted-foreground">Sorted by days remaining (ascending). Reported PDays unchanged.</p>
        </div>
        <div className="max-h-[480px] overflow-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Customer</TableHead>
                <TableHead>Loan No</TableHead>
                <TableHead>Branch</TableHead>
                <TableHead className="text-right">Reported PDays</TableHead>
                <TableHead className="text-right">Adjusted PDays</TableHead>
                <TableHead className="text-right">Days Remaining</TableHead>
                <TableHead className="text-right">Past Due</TableHead>
                <TableHead className="text-right">Outstanding</TableHead>
                <TableHead>Loan Status</TableHead>
                <TableHead>Remedial Status</TableHead>
                <TableHead>Agreed Payment</TableHead>
                <TableHead>Last Contact</TableHead>
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {near.slice(0, 200).map((r) => (
                <TableRow key={r.loan_no} className={r.loan_no === lastVisitedLoan ? "bg-primary/10" : ""}>

                  <TableCell>{r.borrower_name ?? "—"}</TableCell>
                  <TableCell>
                    <Link to="/customers/$loanNo" params={{ loanNo: r.loan_no }} className="font-mono text-xs text-primary hover:underline">{r.loan_no}</Link>
                  </TableCell>
                  <TableCell>{r.branch ?? "—"}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.pdays ?? "—"}</TableCell>
                  <TableCell className="text-right tabular-nums">{r._adj}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    <Badge variant={r._remaining <= 7 ? "destructive" : r._remaining <= 15 ? "default" : "outline"}>{r._remaining}</Badge>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{fmtOMR(r.total_past_due)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmtOMR(r.total_outstanding)}</TableCell>
                  <TableCell>{r.loan_status ?? "—"}</TableCell>
                  <TableCell>{r.collection_status}</TableCell>
                  <TableCell>{fmtDate(r.agreed_payment_date)}</TableCell>
                  <TableCell>{fmtDateTime(r.last_contact_at)}</TableCell>
                  <TableCell className="text-right">
                    <Button asChild size="sm" variant="outline">
                      <Link to="/customers/$loanNo" params={{ loanNo: r.loan_no }}>Open</Link>
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
              {!near.length && (
                <TableRow><TableCell colSpan={13} className="py-10 text-center text-muted-foreground">No loans within 30 days of classification.</TableCell></TableRow>
              )}
            </TableBody>
          </Table>
        </div>
        {near.length > 200 && (
          <div className="px-4 py-2 text-xs text-muted-foreground border-t">Showing first 200 of {near.length}.</div>
        )}
      </Card>
    </section>
  );
}

// ---------------- No Follow-up / Stale Loans ----------------
function NoFollowUpSection({ rows }: { rows: import("@/lib/collections/queries").Customer[] }) {
  const lastVisitedLoan = useLastVisitedLoan();

  const { data: acts = [] } = usePromiseToPay();
  const [tab, setTab] = useState<"missed" | "stale" | "never">(() => loadDash().followTab ?? "missed");
  useEffect(() => { patchDash({ followTab: tab }); }, [tab]);
  const tableRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = tableRef.current;
    if (!el) return;
    const onScroll = () => patchDash({ followScroll: el.scrollTop });
    el.addEventListener("scroll", onScroll, { passive: true });
    const y = loadDash().followScroll ?? 0;
    if (y > 0) requestAnimationFrame(() => { el.scrollTop = y; });
    return () => el.removeEventListener("scroll", onScroll);
  }, [tab]);

  const todayStr = new Date().toISOString().slice(0, 10);

  // latest agreed_payment_date per loan from activities (any outcome where agreed date set)
  const latestAgreedByLoan = useMemo(() => {
    const m = new Map<string, string>();
    for (const a of acts) {
      if (!a.agreed_payment_date) continue;
      if (!m.has(a.loan_no)) m.set(a.loan_no, a.agreed_payment_date);
    }
    return m;
  }, [acts]);

  // last activity created_at per loan
  const lastActivityByLoan = useMemo(() => {
    const m = new Map<string, string>();
    for (const a of acts) {
      if (!m.has(a.loan_no)) m.set(a.loan_no, a.created_at);
    }
    return m;
  }, [acts]);

  const active = rows.filter((r) => r.is_active);

  const enriched = active.map((r) => {
    const agreed = latestAgreedByLoan.get(r.loan_no) ?? null;
    const lastActAt = lastActivityByLoan.get(r.loan_no) ?? r.last_contact_at ?? null;
    const lastActDate = lastActAt ? lastActAt.slice(0, 10) : null;
    const paid = r.last_outcome && PAID_RE.test(r.last_outcome);
    const missedFollowUp = !!agreed && agreed < todayStr && !paid && (!lastActDate || lastActDate <= agreed);
    const staleNoUpdateToday = !!lastActDate && lastActDate < todayStr;
    const neverContacted = !lastActDate && !r.last_contact_at;
    const daysSince = lastActDate ? Math.round((+new Date(todayStr) - +new Date(lastActDate)) / 86400000) : null;
    return { ...r, _agreed: agreed, _lastActAt: lastActAt, _lastActDate: lastActDate, _missed: missedFollowUp, _stale: staleNoUpdateToday, _never: neverContacted, _daysSince: daysSince };
  });

  const missed = enriched.filter((r) => r._missed).sort((a, b) => (a._agreed ?? "").localeCompare(b._agreed ?? ""));
  const stale = enriched.filter((r) => r._stale && !r._missed).sort((a, b) => (b._daysSince ?? 0) - (a._daysSince ?? 0));
  const never = enriched.filter((r) => r._never).sort((a, b) => (b.total_past_due ?? 0) - (a.total_past_due ?? 0));

  const list = tab === "missed" ? missed : tab === "stale" ? stale : never;

  return (
    <section className="space-y-3">
      <div className="flex items-center gap-2">
        <BellOff className="size-4 text-destructive" />
        <h2 className="text-base font-semibold">Follow-up Needed</h2>
        <span className="text-xs text-muted-foreground">Loans with missed promise dates or no recent updates.</span>
      </div>

      <div className="border border-border rounded-2xl overflow-hidden shadow-sm">
        <div className="bg-muted/30 flex flex-wrap items-end gap-1 px-4 pt-3 border-b border-border">
          {([
            ["missed", `Missed Promise Follow-up (${missed.length})`],
            ["stale", `No Update Today (${stale.length})`],
            ["never", `Never Contacted (${never.length})`],
          ] as const).map(([k, label]) => {
            const active = tab === k;
            return (
              <button
                key={k}
                onClick={() => setTab(k)}
                className={
                  "relative -mb-px px-4 py-2.5 text-sm font-medium rounded-t-lg transition-colors border-t border-x " +
                  (active
                    ? "bg-background text-foreground border-border"
                    : "border-transparent text-muted-foreground hover:text-foreground hover:bg-muted/40")
                }
              >
                {label}
              </button>
            );
          })}
          <div className="ml-auto pb-2.5 pr-1 text-xs text-muted-foreground">{list.length} customers</div>
        </div>

        <div className="bg-background overflow-hidden">
          <div ref={tableRef} className="h-[520px] overflow-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Customer</TableHead>
                  <TableHead>Loan No</TableHead>
                  <TableHead>Branch</TableHead>
                  <TableHead>Phone</TableHead>
                  <TableHead className="text-right">Past Due</TableHead>
                  <TableHead>Last Promise Date</TableHead>
                  <TableHead>Last Contact</TableHead>
                  <TableHead className="text-right">Days Since Contact</TableHead>
                  <TableHead>Last Outcome</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.slice(0, 300).map((r) => (
                  <TableRow key={r.loan_no} className={r.loan_no === lastVisitedLoan ? "bg-primary/10" : ""}>
                    <TableCell>{r.borrower_name ?? "—"}</TableCell>
                    <TableCell>
                      <Link to="/customers/$loanNo" params={{ loanNo: r.loan_no }} className="font-mono text-xs text-primary hover:underline">{r.loan_no}</Link>
                    </TableCell>
                    <TableCell>{r.branch ?? "—"}</TableCell>
                    <TableCell className="tabular-nums">{r.phone_no ?? "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmtOMR(r.total_past_due)}</TableCell>
                    <TableCell>{fmtDate(r._agreed)}</TableCell>
                    <TableCell>{r._lastActAt ? fmtDateTime(r._lastActAt) : "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {r._daysSince == null ? <Badge variant="destructive">Never</Badge> :
                        <Badge variant={r._daysSince >= 7 ? "destructive" : r._daysSince >= 3 ? "default" : "outline"}>{r._daysSince}d</Badge>}
                    </TableCell>
                    <TableCell className="max-w-[200px] truncate" title={r.last_outcome ?? ""}>{r.last_outcome ?? "—"}</TableCell>
                    <TableCell className="text-right">
                      <Button asChild size="sm" variant="outline">
                        <Link to="/customers/$loanNo" params={{ loanNo: r.loan_no }}>Open</Link>
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
                {!list.length && (
                  <TableRow><TableCell colSpan={10} className="py-10 text-center text-muted-foreground">No customers in this category. </TableCell></TableRow>
                )}
              </TableBody>
            </Table>
          </div>
          {list.length > 300 && (
            <div className="px-4 py-2 text-xs text-muted-foreground border-t">Showing first 300 of {list.length}.</div>
          )}
        </div>
      </div>
    </section>
  );
}


// ---------------- Promise To Pay ----------------
type PromiseRow = {
  loan_no: string;
  customer_name: string | null;
  phone: string | null;
  past_due: number | null;
  promised_amount: number | null;
  agreed_payment_date: string; // YYYY-MM-DD
  last_contact_at: string | null;
  latest_outcome: string;
  branch: string | null;
};

type ActivityP2P = {
  loan_no: string;
  outcome: string | null;
  promised_amount: number | null;
  agreed_payment_date: string | null;
  created_at: string;
};

function usePromiseToPay() {
  return useQuery({
    queryKey: ["promise-to-pay"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from<ActivityP2P>("activities")
        .select("loan_no,outcome,promised_amount,agreed_payment_date,created_at")
        .order("created_at", { ascending: false })
        .limit(5000);
      if (error) throw error;
      return (data ?? []) as unknown as ActivityP2P[];
    },
  });
}




function PromiseToPaySection({ rows }: { rows: import("@/lib/collections/queries").Customer[] }) {
  const lastVisitedLoan = useLastVisitedLoan();

  const { data: acts = [] } = usePromiseToPay();
  const [quick, setQuick] = useState<"overdue" | "today" | "next7" | "month" | "all">(() => loadDash().p2pQuick ?? "overdue");
  useEffect(() => { patchDash({ p2pQuick: quick }); }, [quick]);
  const tableRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = tableRef.current;
    if (!el) return;
    const onScroll = () => patchDash({ p2pScroll: el.scrollTop });
    el.addEventListener("scroll", onScroll, { passive: true });
    const y = loadDash().p2pScroll ?? 0;
    if (y > 0) requestAnimationFrame(() => { el.scrollTop = y; });
    return () => el.removeEventListener("scroll", onScroll);
  }, [quick]);

  const promises = useMemo<PromiseRow[]>(() => {
    const custMap = new Map(rows.map((c) => [c.loan_no, c]));
    // Walk activities newest-first; first qualifying entry per loan wins
    const seen = new Map<string, PromiseRow>();
    const latestOutcome = new Map<string, string>();
    for (const a of acts) {
      if (!latestOutcome.has(a.loan_no) && a.outcome) latestOutcome.set(a.loan_no, a.outcome);
      if (seen.has(a.loan_no)) continue;
      if (!a.agreed_payment_date) continue;
      if (!a.outcome || !PROMISE_OUTCOMES.test(a.outcome)) continue;
      const c = custMap.get(a.loan_no);
      if (!c || !c.is_active) continue;
      seen.set(a.loan_no, {
        loan_no: a.loan_no,
        customer_name: c.borrower_name,
        phone: c.phone_no,
        past_due: c.total_past_due,
        promised_amount: a.promised_amount,
        agreed_payment_date: a.agreed_payment_date,
        last_contact_at: c.last_contact_at,
        latest_outcome: a.outcome,
        branch: c.branch,
      });
    }
    // Patch latest_outcome with the absolutely latest one (may differ from the promise entry)
    seen.forEach((p) => {
      const lo = latestOutcome.get(p.loan_no);
      if (lo) p.latest_outcome = lo;
    });
    return [...seen.values()];
  }, [acts, rows]);

  const today = new Date(); today.setHours(0, 0, 0, 0);
  const todayStr = today.toISOString().slice(0, 10);
  const in7 = new Date(today); in7.setDate(in7.getDate() + 7);
  const in7Str = in7.toISOString().slice(0, 10);
  const monthEnd = new Date(today.getFullYear(), today.getMonth() + 1, 0).toISOString().slice(0, 10);

  const classify = (p: PromiseRow): "Paid" | "Overdue Promise" | "Due Today" | "Upcoming" => {
    if (PAID_RE.test(p.latest_outcome)) return "Paid";
    if (p.agreed_payment_date < todayStr) return "Overdue Promise";
    if (p.agreed_payment_date === todayStr) return "Due Today";
    return "Upcoming";
  };

  const enriched = promises.map((p) => ({ ...p, _status: classify(p), _days: Math.round((+new Date(p.agreed_payment_date) - +today) / 86400000) }));

  // KPIs
  const dueToday = enriched.filter((p) => p._status === "Due Today").length;
  const overdue = enriched.filter((p) => p._status === "Overdue Promise").length;
  const dueWeek = enriched.filter((p) => p.agreed_payment_date >= todayStr && p.agreed_payment_date <= in7Str && p._status !== "Paid").length;
  const expectedToday = enriched.filter((p) => p._status === "Due Today").reduce((s, p) => s + (p.promised_amount ?? 0), 0);

  const filtered = enriched.filter((p) => {
    if (quick === "all") return true;
    if (quick === "overdue") return p._status === "Overdue Promise";
    if (quick === "today") return p._status === "Due Today";
    if (quick === "next7") return p.agreed_payment_date >= todayStr && p.agreed_payment_date <= in7Str && p._status !== "Paid";
    if (quick === "month") return p.agreed_payment_date >= todayStr && p.agreed_payment_date <= monthEnd && p._status !== "Paid";
    return true;
  });

  const order: Record<string, number> = { "Overdue Promise": 0, "Due Today": 1, "Upcoming": 2, "Paid": 3 };
  const sorted = [...filtered].sort((a, b) => {
    const so = order[a._status] - order[b._status];
    if (so !== 0) return so;
    return a.agreed_payment_date.localeCompare(b.agreed_payment_date);
  });

  const badgeVariant = (s: string): "default" | "outline" | "destructive" | "secondary" =>
    s === "Overdue Promise" ? "destructive" : s === "Due Today" ? "default" : s === "Paid" ? "secondary" : "outline";

  return (
    <section className="space-y-3">
      <div className="flex items-center gap-2">
        <CalendarCheck className="size-4 text-primary" />
        <h2 className="text-base font-semibold">Promise To Pay Monitoring</h2>
        <span className="text-xs text-muted-foreground">Based on agreed payment dates from communication logs.</span>
      </div>


      <div className="border border-border rounded-2xl overflow-hidden shadow-sm">
        <div className="bg-muted/30 flex flex-wrap items-end gap-1 px-4 pt-3 border-b border-border">
          {([
            ["overdue", "Overdue"],
            ["today", "Due Today"],
            ["next7", "Next 7 Days"],
            ["month", "This Month"],
            ["all", "All"],
          ] as const).map(([k, label]) => {
            const active = quick === k;
            return (
              <button
                key={k}
                onClick={() => setQuick(k)}
                className={
                  "relative -mb-px px-4 py-2.5 text-sm font-medium rounded-t-lg transition-colors border-t border-x " +
                  (active
                    ? "bg-background text-foreground border-border"
                    : "border-transparent text-muted-foreground hover:text-foreground hover:bg-muted/40")
                }
              >
                {label}
              </button>
            );
          })}
          <div className="ml-auto pb-2.5 pr-1 text-xs text-muted-foreground">{sorted.length} customers</div>
        </div>

        <div className="bg-background overflow-hidden">
          <div ref={tableRef} className="h-[520px] overflow-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Status</TableHead>
                  <TableHead>Customer</TableHead>
                  <TableHead>Loan No</TableHead>
                  <TableHead>Phone</TableHead>
                  <TableHead className="text-right">Past Due</TableHead>
                  <TableHead className="text-right">Promised</TableHead>
                  <TableHead>Agreed Date</TableHead>
                  <TableHead className="text-right">Days Remaining</TableHead>
                  <TableHead>Last Contact</TableHead>
                  <TableHead>Latest Outcome</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sorted.slice(0, 300).map((p) => (
                  <TableRow key={p.loan_no} className={p.loan_no === lastVisitedLoan ? "bg-primary/10" : ""}>
                    <TableCell><Badge variant={badgeVariant(p._status)}>{p._status}</Badge></TableCell>
                    <TableCell>{p.customer_name ?? "—"}</TableCell>
                    <TableCell>
                      <Link to="/customers/$loanNo" params={{ loanNo: p.loan_no }} className="font-mono text-xs text-primary hover:underline">{p.loan_no}</Link>
                    </TableCell>
                    <TableCell className="tabular-nums">{p.phone ?? "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmtOMR(p.past_due)}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmtOMR(p.promised_amount)}</TableCell>
                    <TableCell>{fmtDate(p.agreed_payment_date)}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {p._days < 0 ? <span className="text-destructive">{p._days}</span> : p._days}
                    </TableCell>
                    <TableCell>{fmtDateTime(p.last_contact_at)}</TableCell>
                    <TableCell className="max-w-[200px] truncate" title={p.latest_outcome}>{p.latest_outcome}</TableCell>
                    <TableCell className="text-right">
                      <Button asChild size="sm" variant="outline">
                        <Link to="/customers/$loanNo" params={{ loanNo: p.loan_no }}>Open</Link>
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
                {!sorted.length && (
                  <TableRow><TableCell colSpan={11} className="py-10 text-center text-muted-foreground">No promises in this view. Log a communication with an agreed payment date to populate.</TableCell></TableRow>
                )}
              </TableBody>
            </Table>
          </div>
          {sorted.length > 300 && (
            <div className="px-4 py-2 text-xs text-muted-foreground border-t">Showing first 300 of {sorted.length}.</div>
          )}
        </div>
      </div>

    </section>
  );
}

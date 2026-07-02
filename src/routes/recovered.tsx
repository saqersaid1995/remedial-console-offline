import { createFileRoute, Link } from "@tanstack/react-router";
import { Fragment, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import * as XLSX from "xlsx";
import {
  Download,
  Info,
  TrendingDown,
  CheckCircle2,
  Clock,
  XCircle,
  ChevronRight,
  ChevronDown,
} from "lucide-react";

import { PageHeader, PageBody } from "@/components/page-shell";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { localdb as supabase } from "@/lib/localdb/supabase-shim";
import { fmtDateTime, fmtOMR, fmtInt } from "@/lib/collections/format";

export const Route = createFileRoute("/recovered")({
  component: RecoveredPage,
});

// ============================================================================
// Status model — only three buckets visible to the user
// ============================================================================
type BucketKey = "counted" | "pending" | "excluded";

const BUCKET_LABEL: Record<BucketKey, string> = {
  counted: "Counted for KPI",
  pending: "Pending Verification",
  excluded: "Excluded",
};

const BUCKET_STYLE: Record<BucketKey, string> = {
  counted:
    "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/30",
  pending:
    "bg-amber-500/15 text-amber-700 dark:text-amber-400 border-amber-500/30",
  excluded: "bg-red-500/15 text-red-700 dark:text-red-400 border-red-500/30",
};

const BUCKET_ICON: Record<BucketKey, typeof CheckCircle2> = {
  counted: CheckCircle2,
  pending: Clock,
  excluded: XCircle,
};

// ============================================================================
// Types & queries
// ============================================================================
type Recovery = {
  id: string;
  loan_number: string;
  customer_name: string | null;
  previous_past_due: number | null;
  current_past_due: number | null;
  recovered_amount: number | null;
  pdays_before: number | null;
  pdays_after: number | null;
  recovery_type: string | null;
  recovery_status: string | null;
  reason: string | null;
  last_activity_date: string | null;
  has_recent_activity: boolean | null;
  exit_reason: string | null;
  recovery_date: string;
};

// Normalise every legacy/new status into one of three buckets.
function toBucket(r: Recovery): BucketKey {
  const s = r.recovery_status ?? "";
  if (s === "Recovered - Counted for Officer" || s === "confirmed") return "counted";
  if (s === "Pending Posting") return "pending";
  if (s === "Excluded - 120+ Days") return "excluded";
  if (s === "Recovered - Not Counted for Officer") return "excluded";
  if (s === "Not Recovered") return "excluded";
  // Legacy
  if (s === "likely") return r.has_recent_activity ? "counted" : "excluded";
  if (s === "suspicious") {
    if ((r.pdays_before ?? 0) === 0) return "pending";
    return "excluded";
  }
  return "excluded";
}

function useRecoveries() {
  return useQuery({
    queryKey: ["recoveries"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from<Recovery>("recovery_tracking")
        .select(
          "id, loan_number, customer_name, previous_past_due, current_past_due, recovered_amount, pdays_before, pdays_after, recovery_type, recovery_status, reason, last_activity_date, has_recent_activity, exit_reason, recovery_date",
        )
        .order("recovery_date", { ascending: false })
        .limit(10000);
      if (error) throw error;
      return (data ?? []) as unknown as Recovery[];
    },
  });
}

const dayStart = (offsetDays = 0): Date => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - offsetDays);
  return d;
};
const monthFirst = (): Date => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(1);
  return d;
};

// ============================================================================
function RecoveredPage() {
  const queryClient = useQueryClient();
  const { data: recoveries = [], isLoading } = useRecoveries();
  const [savingId, setSavingId] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const toggleExpand = (loanNo: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(loanNo)) next.delete(loanNo);
      else next.add(loanNo);
      return next;
    });


  const BUCKET_TO_STATUS: Record<BucketKey, string> = {
    counted: "Recovered - Counted for Officer",
    pending: "Pending Posting",
    excluded: "Excluded - 120+ Days",
  };

  const updateBucket = async (row: { id: string; _bucket: BucketKey }, next: BucketKey) => {
    if (next === row._bucket) return;
    setSavingId(row.id);
    const { error } = await supabase
      .from("recovery_tracking")
      .update({
        recovery_status: BUCKET_TO_STATUS[next],
        reviewed: true,
        reviewed_at: new Date().toISOString(),
      })
      .eq("id", row.id);
    setSavingId(null);
    if (error) {
      toast.error("تعذر تحديث الحالة: " + error.message);
      return;
    }
    toast.success("تم تحديث الحالة");
    queryClient.invalidateQueries({ queryKey: ["recoveries"] });
  };

  // Filters
  const [period, setPeriod] = useState<string>("month");
  const [fromD, setFromD] = useState("");
  const [toD, setToD] = useState("");
  const [q, setQ] = useState("");
  const [fStatus, setFStatus] = useState<string>("all");
  const [showLogic, setShowLogic] = useState(false);

  const decorated = useMemo(
    () => recoveries.map((r) => ({ ...r, _bucket: toBucket(r) })),
    [recoveries],
  );

  const { rangeFrom, rangeTo } = useMemo(() => {
    if (period === "custom") {
      return {
        rangeFrom: fromD ? new Date(fromD) : null,
        rangeTo: toD ? new Date(toD + "T23:59:59") : null,
      };
    }
    if (period === "today") return { rangeFrom: dayStart(0), rangeTo: null };
    if (period === "7d") return { rangeFrom: dayStart(7), rangeTo: null };
    if (period === "30d") return { rangeFrom: dayStart(30), rangeTo: null };
    if (period === "month") return { rangeFrom: monthFirst(), rangeTo: null };
    return { rangeFrom: null, rangeTo: null };
  }, [period, fromD, toD]);

  // Period-scoped (ignore status/search — used for KPIs)
  const inPeriod = useMemo(
    () =>
      decorated.filter((r) => {
        const d = new Date(r.recovery_date);
        if (rangeFrom && d < rangeFrom) return false;
        if (rangeTo && d > rangeTo) return false;
        return true;
      }),
    [decorated, rangeFrom, rangeTo],
  );

  // Final filtered for the table
  const filtered = useMemo(() => {
    const ql = q.trim().toLowerCase();
    return inPeriod.filter((r) => {
      if (fStatus !== "all" && r._bucket !== fStatus) return false;
      if (ql) {
        const blob = `${r.loan_number} ${r.customer_name ?? ""}`.toLowerCase();
        if (!blob.includes(ql)) return false;
      }
      return true;
    });
  }, [inPeriod, fStatus, q]);

  // Group rounds by loan_number — one parent row per loan, expandable to show each round
  type DecoratedRow = (typeof filtered)[number];
  const grouped = useMemo(() => {
    const map = new Map<string, DecoratedRow[]>();
    filtered.forEach((r) => {
      const arr = map.get(r.loan_number) ?? [];
      arr.push(r);
      map.set(r.loan_number, arr);
    });
    return [...map.entries()]
      .map(([loan_number, rounds]) => {
        const sorted = [...rounds].sort(
          (a, b) =>
            new Date(b.recovery_date).getTime() -
            new Date(a.recovery_date).getTime(),
        );
        const latest = sorted[0];
        const totalRecovered = rounds
          .filter((r) => r._bucket === "counted")
          .reduce((s, r) => s + (r.recovered_amount ?? 0), 0);
        const totalAllRecovered = rounds.reduce(
          (s, r) => s + (r.recovered_amount ?? 0),
          0,
        );
        const remainingPastDue = latest.current_past_due ?? 0;
        const buckets = {
          counted: rounds.filter((r) => r._bucket === "counted").length,
          pending: rounds.filter((r) => r._bucket === "pending").length,
          excluded: rounds.filter((r) => r._bucket === "excluded").length,
        };
        return {
          loan_number,
          rounds: sorted,
          latest,
          totalRecovered,
          totalAllRecovered,
          remainingPastDue,
          buckets,
        };
      })
      .sort(
        (a, b) =>
          new Date(b.latest.recovery_date).getTime() -
          new Date(a.latest.recovery_date).getTime(),
      );
  }, [filtered]);

  // KPIs
  const kpi = useMemo(() => {
    const counted = inPeriod.filter((r) => r._bucket === "counted");
    const pending = inPeriod.filter((r) => r._bucket === "pending");
    const excluded = inPeriod.filter((r) => r._bucket === "excluded");
    return {
      countedCount: counted.length,
      countedAmount: counted.reduce(
        (s, r) => s + (r.recovered_amount ?? 0),
        0,
      ),
      pendingCount: pending.length,
      excludedCount: excluded.length,
    };
  }, [inPeriod]);

  const exportXlsx = () => {
    // Summary sheet: one row per loan (matches the on-screen grouped view)
    const summaryRows = grouped.map((g) => ({
      loan_number: g.loan_number,
      customer_name: g.latest.customer_name ?? "",
      latest_recovery_date: fmtDateTime(g.latest.recovery_date),
      rounds_count: g.rounds.length,
      counted_rounds: g.buckets.counted,
      pending_rounds: g.buckets.pending,
      excluded_rounds: g.buckets.excluded,
      total_recovered_counted: g.totalRecovered,
      total_recovered_all: g.totalAllRecovered,
      remaining_past_due: g.remainingPastDue,
    }));
    // Details sheet: every round, grouped/sorted by loan
    const detailRows = grouped.flatMap((g) =>
      g.rounds.map((r, idx) => ({
        loan_number: g.loan_number,
        round: idx + 1,
        recovery_date: fmtDateTime(r.recovery_date),
        customer_name: r.customer_name ?? "",
        previous_past_due: r.previous_past_due ?? 0,
        current_past_due: r.current_past_due ?? 0,
        recovered_amount: r.recovered_amount ?? 0,
        previous_pdays: r.pdays_before ?? "",
        current_pdays: r.pdays_after ?? "",
        last_activity_date: r.last_activity_date
          ? fmtDateTime(r.last_activity_date)
          : "",
        recovery_status: BUCKET_LABEL[r._bucket],
      })),
    );
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(summaryRows),
      "Summary",
    );
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(detailRows),
      "Rounds Detail",
    );
    XLSX.writeFile(
      wb,
      `recovered_loans_${new Date().toISOString().slice(0, 10)}.xlsx`,
    );
  };


  return (
    <>
      <PageHeader
        title="Recovered Loans"
        subtitle="Which overdue loans were successfully recovered because of collection efforts."
        actions={
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => setShowLogic((v) => !v)}
            >
              <Info className="size-4" /> How recovery works
            </Button>
            <Button size="sm" onClick={exportXlsx}>
              <Download className="size-4" /> Export
            </Button>
          </div>
        }
      />
      <PageBody>
        <div className="space-y-6 max-w-[1400px] mx-auto w-full">
          {showLogic && <LogicBox onClose={() => setShowLogic(false)} />}

          {/* Period selector */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-muted-foreground mr-1">
              Period:
            </span>
            {[
              { v: "today", label: "Today" },
              { v: "7d", label: "Last 7 Days" },
              { v: "30d", label: "Last 30 Days" },
              { v: "month", label: "This Month" },
              { v: "all", label: "All Time" },
              { v: "custom", label: "Custom" },
            ].map((opt) => (
              <Button
                key={opt.v}
                size="sm"
                variant={period === opt.v ? "default" : "outline"}
                onClick={() => setPeriod(opt.v)}
              >
                {opt.label}
              </Button>
            ))}
            {period === "custom" && (
              <div className="flex items-center gap-2 ml-2">
                <Input
                  type="date"
                  value={fromD}
                  onChange={(e) => setFromD(e.target.value)}
                  className="h-8 w-auto"
                />
                <span className="text-xs text-muted-foreground">→</span>
                <Input
                  type="date"
                  value={toD}
                  onChange={(e) => setToD(e.target.value)}
                  className="h-8 w-auto"
                />
              </div>
            )}
          </div>

          {/* KPI Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <Kpi
              label="Recovered Loans"
              value={fmtInt(kpi.countedCount)}
              hint="Counted for KPI"
            />
            <Kpi
              label="Recovered Amount"
              value={fmtOMR(kpi.countedAmount)}
              hint="Total overdue collected"
            />
            <Kpi
              label="Pending Verification"
              value={fmtInt(kpi.pendingCount)}
              hint="PDays = 0, awaiting next upload"
            />
            <Kpi
              label="Excluded Recoveries"
              value={fmtInt(kpi.excludedCount)}
              hint="No activity / 120+ days / technical"
            />
          </div>

          {/* Recovered Loans List */}
          <Card className="p-0 overflow-hidden">
            <div className="p-4 border-b flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold mr-auto">Recovered Loans</h3>
              <Input
                placeholder="Search loan or customer…"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                className="h-9 w-56"
              />

              <Select value={fStatus} onValueChange={setFStatus}>
                <SelectTrigger className="h-9 w-44">
                  <SelectValue placeholder="Status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Statuses</SelectItem>
                  <SelectItem value="counted">Counted for KPI</SelectItem>
                  <SelectItem value="pending">Pending Verification</SelectItem>
                  <SelectItem value="excluded">Excluded</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-8"></TableHead>
                    <TableHead>Latest Recovery</TableHead>
                    <TableHead>Loan Number</TableHead>
                    <TableHead>Customer</TableHead>
                    <TableHead className="text-right">Prev Past Due</TableHead>
                    <TableHead className="text-right">Curr Past Due</TableHead>
                    <TableHead className="text-right">Recovered (KPI)</TableHead>
                    <TableHead className="text-right">Prev PDays</TableHead>
                    <TableHead className="text-right">Curr PDays</TableHead>
                    <TableHead>Last Activity</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {grouped.slice(0, 1000).map((g) => {
                    const r = g.latest;
                    const Icon = BUCKET_ICON[r._bucket];
                    const isOpen = expanded.has(g.loan_number);
                    const hasMultiple = g.rounds.length > 1;
                    return (
                      <Fragment key={g.loan_number}>

                        <TableRow
                          key={g.loan_number}
                          className={hasMultiple ? "cursor-pointer" : ""}
                          onClick={
                            hasMultiple ? () => toggleExpand(g.loan_number) : undefined
                          }
                        >
                          <TableCell className="w-8">
                            {hasMultiple ? (
                              isOpen ? (
                                <ChevronDown className="size-4 text-muted-foreground" />
                              ) : (
                                <ChevronRight className="size-4 text-muted-foreground" />
                              )
                            ) : null}
                          </TableCell>
                          <TableCell className="whitespace-nowrap text-xs">
                            {fmtDateTime(r.recovery_date)}
                            {hasMultiple && (
                              <span className="ml-1.5 inline-flex items-center justify-center rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                                {g.rounds.length} rounds
                              </span>
                            )}
                          </TableCell>
                          <TableCell>
                            <Link
                              to="/customers/$loanNo"
                              params={{ loanNo: r.loan_number }}
                              className="font-mono text-xs text-primary hover:underline"
                              onClick={(e) => e.stopPropagation()}
                            >
                              {r.loan_number}
                            </Link>
                          </TableCell>
                          <TableCell className="max-w-[200px] truncate">
                            {r.customer_name ?? "—"}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {fmtOMR(r.previous_past_due)}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {fmtOMR(r.current_past_due)}
                          </TableCell>
                          <TableCell className="text-right tabular-nums font-medium text-emerald-600 dark:text-emerald-400">
                            {fmtOMR(g.totalRecovered)}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {r.pdays_before ?? "—"}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {r.pdays_after ?? "—"}
                          </TableCell>
                          <TableCell className="whitespace-nowrap text-xs">
                            {r.last_activity_date
                              ? fmtDateTime(r.last_activity_date)
                              : "—"}
                          </TableCell>
                          <TableCell onClick={(e) => e.stopPropagation()}>
                            {hasMultiple ? (
                              <div className="flex flex-wrap gap-1">
                                {g.buckets.counted > 0 && (
                                  <Badge
                                    variant="outline"
                                    className={BUCKET_STYLE.counted + " text-[10px] h-5"}
                                  >
                                    {g.buckets.counted} Counted
                                  </Badge>
                                )}
                                {g.buckets.pending > 0 && (
                                  <Badge
                                    variant="outline"
                                    className={BUCKET_STYLE.pending + " text-[10px] h-5"}
                                  >
                                    {g.buckets.pending} Pending
                                  </Badge>
                                )}
                                {g.buckets.excluded > 0 && (
                                  <Badge
                                    variant="outline"
                                    className={BUCKET_STYLE.excluded + " text-[10px] h-5"}
                                  >
                                    {g.buckets.excluded} Excluded
                                  </Badge>
                                )}
                              </div>
                            ) : (
                              <Select
                                value={r._bucket}
                                onValueChange={(v) => updateBucket(r, v as BucketKey)}
                                disabled={savingId === r.id}
                              >
                                <SelectTrigger
                                  className={
                                    "h-8 w-[180px] gap-1 border " + BUCKET_STYLE[r._bucket]
                                  }
                                >
                                  <span className="flex items-center gap-1 text-xs">
                                    <Icon className="size-3" />
                                    {BUCKET_LABEL[r._bucket]}
                                  </span>
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="counted">Counted for KPI</SelectItem>
                                  <SelectItem value="pending">Pending Verification</SelectItem>
                                  <SelectItem value="excluded">Excluded</SelectItem>
                                </SelectContent>
                              </Select>
                            )}
                          </TableCell>
                        </TableRow>
                        {hasMultiple && isOpen && (
                          <TableRow
                            key={g.loan_number + "-detail"}
                            className="bg-muted/30 hover:bg-muted/30"
                          >
                            <TableCell colSpan={11} className="p-0">
                              <div className="px-6 py-3">
                                <div className="text-[11px] font-semibold text-muted-foreground mb-2 uppercase tracking-wide">
                                  Recovery rounds for loan {g.loan_number}
                                </div>
                                <Table>
                                  <TableHeader>
                                    <TableRow className="hover:bg-transparent">
                                      <TableHead className="h-8">Date</TableHead>
                                      <TableHead className="h-8 text-right">Prev PD</TableHead>
                                      <TableHead className="h-8 text-right">Curr PD</TableHead>
                                      <TableHead className="h-8 text-right">Recovered</TableHead>
                                      <TableHead className="h-8 text-right">Prev / Curr PDays</TableHead>
                                      <TableHead className="h-8">Type</TableHead>
                                      <TableHead className="h-8">Status</TableHead>
                                    </TableRow>
                                  </TableHeader>
                                  <TableBody>
                                    {g.rounds.map((rd) => {
                                      const RIcon = BUCKET_ICON[rd._bucket];
                                      return (
                                        <TableRow key={rd.id} className="hover:bg-transparent">
                                          <TableCell className="text-xs whitespace-nowrap">
                                            {fmtDateTime(rd.recovery_date)}
                                          </TableCell>
                                          <TableCell className="text-right tabular-nums text-xs">
                                            {fmtOMR(rd.previous_past_due)}
                                          </TableCell>
                                          <TableCell className="text-right tabular-nums text-xs">
                                            {fmtOMR(rd.current_past_due)}
                                          </TableCell>
                                          <TableCell className="text-right tabular-nums text-xs font-medium text-emerald-600 dark:text-emerald-400">
                                            {fmtOMR(rd.recovered_amount)}
                                          </TableCell>
                                          <TableCell className="text-right tabular-nums text-xs">
                                            {(rd.pdays_before ?? "—") + " → " + (rd.pdays_after ?? "—")}
                                          </TableCell>
                                          <TableCell className="text-xs text-muted-foreground">
                                            {rd.recovery_type ?? "—"}
                                          </TableCell>
                                          <TableCell>
                                            <Select
                                              value={rd._bucket}
                                              onValueChange={(v) =>
                                                updateBucket(rd, v as BucketKey)
                                              }
                                              disabled={savingId === rd.id}
                                            >
                                              <SelectTrigger
                                                className={
                                                  "h-7 w-[170px] gap-1 border " +
                                                  BUCKET_STYLE[rd._bucket]
                                                }
                                              >
                                                <span className="flex items-center gap-1 text-xs">
                                                  <RIcon className="size-3" />
                                                  {BUCKET_LABEL[rd._bucket]}
                                                </span>
                                              </SelectTrigger>
                                              <SelectContent>
                                                <SelectItem value="counted">Counted for KPI</SelectItem>
                                                <SelectItem value="pending">Pending Verification</SelectItem>
                                                <SelectItem value="excluded">Excluded</SelectItem>
                                              </SelectContent>
                                            </Select>
                                          </TableCell>
                                        </TableRow>
                                      );
                                    })}
                                  </TableBody>
                                </Table>
                              </div>
                            </TableCell>
                          </TableRow>
                        )}
                      </Fragment>

                    );
                  })}
                  {!isLoading && !filtered.length && (
                    <TableRow>
                      <TableCell colSpan={11} className="py-16 text-center">
                        <TrendingDown className="size-8 mx-auto mb-3 opacity-40" />
                        <div className="text-base font-medium">

                          No recovered loans were detected during the selected period.
                        </div>
                        <div className="text-sm text-muted-foreground mt-1.5">
                          Upload a newer overdue report to identify recovered loans.
                        </div>
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>
            {grouped.length > 1000 && (
              <div className="px-4 py-2 text-xs text-muted-foreground border-t">
                Showing first 1000 of {grouped.length} loans. Use Export for the full list.
              </div>
            )}

          </Card>
        </div>
      </PageBody>
    </>
  );
}

// ============================================================================
function Kpi({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint: string;
}) {
  return (
    <Card className="p-5 border bg-card text-card-foreground shadow-sm">
      <div className="text-xs text-muted-foreground font-medium">
        {label}
      </div>
      <div className="text-2xl font-semibold tabular-nums mt-1.5">{value}</div>
      <p className="text-xs text-muted-foreground/80 mt-1">{hint}</p>
    </Card>
  );
}

function LogicBox({ onClose }: { onClose: () => void }) {
  return (
    <Card className="p-5 border-primary/30 bg-primary/5">
      <div className="flex items-start justify-between gap-3 mb-3">
        <div className="flex items-center gap-2">
          <Info className="size-4 text-primary" />
          <h3 className="text-sm font-semibold">How recovery is calculated</h3>
        </div>
        <button
          onClick={onClose}
          className="text-xs text-muted-foreground hover:text-foreground"
        >
          Close
        </button>
      </div>
      <div className="grid md:grid-cols-2 gap-5 text-sm">
        <div>
          <div className="font-medium mb-2">A loan counts as Recovered only when:</div>
          <ul className="list-disc pl-5 space-y-1 text-muted-foreground">
            <li>It existed in a previous overdue upload.</li>
            <li>Past Due decreased or became zero.</li>
            <li>PDays decreased or became zero.</li>
            <li>It was not already current in the previous upload.</li>
            <li>Recovery happened within 120 PDays.</li>
            <li>An activity was logged within the last 30 days.</li>
          </ul>
        </div>
        <div>
          <div className="font-medium mb-2">Status meanings:</div>
          <ul className="space-y-2">
            <li className="flex items-start gap-2">
              <Badge variant="outline" className={BUCKET_STYLE.counted + " gap-1 mt-0.5"}>
                <CheckCircle2 className="size-3" /> Counted for KPI
              </Badge>
              <span className="text-muted-foreground text-xs">
                Recovery verified and credited.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <Badge variant="outline" className={BUCKET_STYLE.pending + " gap-1 mt-0.5"}>
                <Clock className="size-3" /> Pending Verification
              </Badge>
              <span className="text-muted-foreground text-xs">
                PDays reached zero — awaiting confirmation in next upload.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <Badge variant="outline" className={BUCKET_STYLE.excluded + " gap-1 mt-0.5"}>
                <XCircle className="size-3" /> Excluded
              </Badge>
              <span className="text-muted-foreground text-xs">
                No activity / over 120 PDays / technical exclusion.
              </span>
            </li>
          </ul>
        </div>
      </div>
    </Card>
  );
}

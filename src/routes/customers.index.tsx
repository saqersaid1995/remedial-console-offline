import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import * as XLSX from "xlsx";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { PageHeader, PageBody } from "@/components/page-shell";
import { useCustomers } from "@/lib/collections/queries";
import { fmtOMR, fmtDate, fmtInt } from "@/lib/collections/format";
import { Download, Search, MessageCircle, ArrowUpDown } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import {
  ColumnFilterButton,
  emptyText,
  emptyNumber,
  emptyDate,
  emptyMulti,
  isFilterActive,
  applyFilter,
  type ColumnFilter,
} from "@/components/column-filter";

export const Route = createFileRoute("/customers/")({
  head: () => ({ meta: [{ title: "Customers · Remedial" }] }),
  component: CustomersList,
});

const STATUS_BADGE: Record<string, string> = {
  pending: "bg-muted text-muted-foreground",
  contacted: "bg-primary/10 text-primary",
  promised: "bg-warning/15 text-warning",
  paid: "bg-success/15 text-success",
  escalated: "bg-destructive/15 text-destructive",
};

type SortKey =
  | "borrower_name"
  | "loan_no"
  | "phone_no"
  | "total_past_due"
  | "pdays"
  | "loan_status"
  | "collection_status"
  | "agreed_payment_date"
  | "payment_mode"
  | "last_event_note"
  | "last_event_date";

type FilterKey =
  | "borrower_name"
  | "loan_no"
  | "phone_no"
  | "total_past_due"
  | "pdays"
  | "loan_status"
  | "collection_status"
  | "agreed_payment_date"
  | "payment_mode"
  | "last_event_note"
  | "last_event_date";

const INITIAL_FILTERS: Record<FilterKey, ColumnFilter> = {
  borrower_name: emptyText(),
  loan_no: emptyText(),
  phone_no: emptyText(),
  total_past_due: emptyNumber(),
  pdays: emptyNumber(),
  loan_status: emptyMulti(),
  collection_status: emptyMulti(),
  agreed_payment_date: emptyDate(),
  payment_mode: emptyMulti(),
  last_event_note: emptyText(),
  last_event_date: emptyDate(),
};

const STATE_KEY = "customers-list-state-v1";

type PersistedState = {
  q: string;
  filters: Record<FilterKey, ColumnFilter>;
  sort: { key: SortKey; dir: "asc" | "desc" };
  scrollY: number;
};

function loadState(): PersistedState | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(STATE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as PersistedState;
  } catch {
    return null;
  }
}

function CustomersList() {
  const { data, isLoading } = useCustomers();
  const initial = useRef<PersistedState | null>(loadState());
  const [q, setQ] = useState(() => initial.current?.q ?? "");
  const [filters, setFilters] = useState<Record<FilterKey, ColumnFilter>>(
    () => initial.current?.filters ?? INITIAL_FILTERS,
  );
  const [sort, setSort] = useState<{ key: SortKey; dir: "asc" | "desc" }>(
    () => initial.current?.sort ?? { key: "total_past_due", dir: "desc" },
  );
  const [hideInactive, setHideInactive] = useState<boolean>(() => {
    if (typeof window === "undefined") return true;
    const v = sessionStorage.getItem("customers-hide-inactive");
    return v === null ? true : v === "1";
  });
  useEffect(() => {
    if (typeof window === "undefined") return;
    sessionStorage.setItem("customers-hide-inactive", hideInactive ? "1" : "0");
  }, [hideInactive]);

  const rows = data ?? [];
  const lastVisitedLoan = typeof window !== "undefined" ? sessionStorage.getItem("last-visited-loan") : null;
  const highlightRef = useRef<HTMLTableRowElement | null>(null);
  const highlightScrolled = useRef(false);
  useEffect(() => {
    if (highlightScrolled.current) return;
    if (isLoading) return;
    if (!lastVisitedLoan) return;
    if (!highlightRef.current) return;
    // If the row is not already visible after scroll restore, bring it into view
    const r = highlightRef.current.getBoundingClientRect();
    const visible = r.top >= 0 && r.bottom <= window.innerHeight;
    if (!visible) highlightRef.current.scrollIntoView({ block: "center" });
    highlightScrolled.current = true;
  }, [isLoading, lastVisitedLoan]);


  // Persist filters/search/sort on every change
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const prev = loadState();
      const state: PersistedState = {
        q,
        filters,
        sort,
        scrollY: prev?.scrollY ?? 0,
      };
      sessionStorage.setItem(STATE_KEY, JSON.stringify(state));
    } catch {
      /* ignore */
    }
  }, [q, filters, sort]);

  // Save scroll position before navigating away
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onScroll = () => {
      try {
        const raw = sessionStorage.getItem(STATE_KEY);
        const parsed = raw ? JSON.parse(raw) : {};
        parsed.scrollY = window.scrollY;
        sessionStorage.setItem(STATE_KEY, JSON.stringify(parsed));
      } catch {
        /* ignore */
      }
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Restore scroll once data has loaded
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current) return;
    if (isLoading) return;
    const y = initial.current?.scrollY ?? 0;
    if (y > 0) {
      requestAnimationFrame(() => window.scrollTo(0, y));
    }
    restored.current = true;
  }, [isLoading]);

  const statusOptions = useMemo(
    () => Array.from(new Set(rows.map((r) => r.loan_status ?? ""))).filter(Boolean).sort(),
    [rows],
  );
  const collOptions = useMemo(
    () => Array.from(new Set(rows.map((r) => r.collection_status ?? ""))).filter(Boolean).sort(),
    [rows],
  );
  const eventNoteOptions = useMemo(
    () => Array.from(new Set(rows.map((r) => r.last_event_note ?? ""))).filter(Boolean).sort(),
    [rows],
  );
  const paymentModeOptions = useMemo(
    () => Array.from(new Set(rows.map((r) => r.payment_mode ?? ""))).filter(Boolean).sort(),
    [rows],
  );

  const filtered = useMemo(() => {
    const ql = q.toLowerCase().trim();
    let list = rows.filter((r) => {
      if (hideInactive) {
        const isPaid = r.collection_status === "paid";
        const isOver120 = (r.pdays ?? 0) > 120;
        const isRemoved = r.removed_from_latest_upload;
        if (isPaid || isOver120 || isRemoved) return false;
      }
      if (ql) {
        const blob = `${r.borrower_name ?? ""} ${r.loan_no} ${r.phone_no ?? ""}`.toLowerCase();
        if (!blob.includes(ql)) return false;
      }
      if (!applyFilter(filters.borrower_name, r.borrower_name)) return false;
      if (!applyFilter(filters.loan_no, r.loan_no)) return false;
      if (!applyFilter(filters.phone_no, r.phone_no)) return false;
      if (!applyFilter(filters.total_past_due, r.total_past_due)) return false;
      if (!applyFilter(filters.pdays, r.pdays)) return false;
      if (!applyFilter(filters.loan_status, r.loan_status ?? "")) return false;
      if (!applyFilter(filters.collection_status, r.collection_status ?? "")) return false;
      if (!applyFilter(filters.agreed_payment_date, r.agreed_payment_date)) return false;
      if (!applyFilter(filters.payment_mode, r.payment_mode ?? "")) return false;
      if (!applyFilter(filters.last_event_note, r.last_event_note ?? "")) return false;
      if (!applyFilter(filters.last_event_date, r.last_event_date)) return false;
      return true;
    });
    list = [...list].sort((a, b) => {
      const av = a[sort.key] as string | number | null;
      const bv = b[sort.key] as string | number | null;
      if (av == null && bv == null) return 0;
      if (av == null) return 1;
      if (bv == null) return -1;
      if (av < bv) return sort.dir === "asc" ? -1 : 1;
      if (av > bv) return sort.dir === "asc" ? 1 : -1;
      return 0;
    });
    return list;
  }, [rows, q, filters, sort, hideInactive]);

  const hiddenCount = useMemo(() => {
    if (!hideInactive) return 0;
    return rows.filter(
      (r) => r.collection_status === "paid" || (r.pdays ?? 0) > 120 || r.removed_from_latest_upload,
    ).length;
  }, [rows, hideInactive]);

  const totals = useMemo(
    () => ({
      count: filtered.length,
      past_due: filtered.reduce((s, r) => s + (r.total_past_due ?? 0), 0),
      outstanding: filtered.reduce((s, r) => s + (r.total_outstanding ?? 0), 0),
    }),
    [filtered],
  );

  const activeFilterCount = useMemo(
    () => Object.values(filters).filter(isFilterActive).length + (q.trim() ? 1 : 0),
    [filters, q],
  );

  const exportXlsx = () => {
    const data = filtered.map((r) => ({
      "Loan No": r.loan_no,
      Customer: r.borrower_name,
      Phone: r.phone_no,
      Branch: r.branch,
      "Loan Status": r.loan_status,
      "Past Due": r.total_past_due,
      Outstanding: r.total_outstanding,
      "Days Past Due": r.pdays,
      "Remedial Status": r.collection_status,
      "Agreed Payment Date": r.agreed_payment_date,
      "Payment Mode": r.payment_mode,
      "Last Outcome": r.last_outcome,
      "Last Contact": r.last_contact_at,
      "Removed From Latest Upload": r.removed_from_latest_upload ? "Yes" : "No",
    }));
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Customers");
    XLSX.writeFile(wb, `remedial_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const toggleSort = (key: SortKey) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: "desc" }));

  const setFilter = (key: FilterKey) => (f: ColumnFilter) =>
    setFilters((prev) => ({ ...prev, [key]: f }));

  const clearAll = () => {
    setFilters(INITIAL_FILTERS);
    setQ("");
  };

  return (
    <>
      <PageHeader
        title="Overdue Customers"
        subtitle={`${fmtInt(totals.count)} accounts · Past Due ${fmtOMR(totals.past_due)} · Outstanding ${fmtOMR(totals.outstanding)}`}
        actions={
          <Button variant="outline" onClick={exportXlsx} disabled={!filtered.length}>
            <Download className="size-4" /> Export Excel
          </Button>
        }
      />
      <PageBody>
        <Card className="p-3">
          <div className="flex flex-wrap gap-2 items-center">
            <div className="relative flex-1 min-w-[260px]">
              <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
              <Input
                className="pl-8"
                placeholder="Quick search name, loan no, phone…"
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
            </div>
            {activeFilterCount > 0 && (
              <Button variant="ghost" size="sm" onClick={clearAll}>
                Clear {activeFilterCount} filter{activeFilterCount > 1 ? "s" : ""}
              </Button>
            )}
            <label className="flex items-center gap-2 text-xs cursor-pointer select-none px-2 py-1.5 rounded-md border bg-muted/30 hover:bg-muted/50">
              <Checkbox
                checked={hideInactive}
                onCheckedChange={(v) => setHideInactive(v === true)}
              />
              <span className="font-medium">Hide paid and over-120-day loans</span>
              {hiddenCount > 0 && (
                <span className="text-muted-foreground">({hiddenCount} مخفي)</span>
              )}
            </label>
            <span className="text-xs text-muted-foreground ml-auto">
              Tip: click the funnel icon on any column header for Excel-style filters
            </span>
          </div>
        </Card>

        <Card className="p-0 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-xs uppercase text-muted-foreground">
                <tr>
                  <Th
                    label="Customer"
                    sortKey="borrower_name"
                    sort={sort}
                    onSort={toggleSort}
                    filter={filters.borrower_name}
                    onFilter={setFilter("borrower_name")}
                  />
                  <Th
                    label="Loan No"
                    sortKey="loan_no"
                    sort={sort}
                    onSort={toggleSort}
                    filter={filters.loan_no}
                    onFilter={setFilter("loan_no")}
                  />
                  <Th
                    label="Phone"
                    sortKey="phone_no"
                    sort={sort}
                    onSort={toggleSort}
                    filter={filters.phone_no}
                    onFilter={setFilter("phone_no")}
                  />
                  <Th
                    label="Past Due"
                    sortKey="total_past_due"
                    sort={sort}
                    onSort={toggleSort}
                    filter={filters.total_past_due}
                    onFilter={setFilter("total_past_due")}
                    align="right"
                  />
                  <Th
                    label="PDays"
                    sortKey="pdays"
                    sort={sort}
                    onSort={toggleSort}
                    filter={filters.pdays}
                    onFilter={setFilter("pdays")}
                    align="right"
                  />
                  <Th
                    label="Loan Status"
                    sortKey="loan_status"
                    sort={sort}
                    onSort={toggleSort}
                    filter={filters.loan_status}
                    onFilter={setFilter("loan_status")}
                    options={statusOptions}
                  />
                  <Th
                    label="Remedial"
                    sortKey="collection_status"
                    sort={sort}
                    onSort={toggleSort}
                    filter={filters.collection_status}
                    onFilter={setFilter("collection_status")}
                    options={collOptions}
                  />
                  <Th
                    label="Agreed Payment"
                    sortKey="agreed_payment_date"
                    sort={sort}
                    onSort={toggleSort}
                    filter={filters.agreed_payment_date}
                    onFilter={setFilter("agreed_payment_date")}
                  />
                  <Th
                    label="Payment Mode"
                    sortKey="payment_mode"
                    sort={sort}
                    onSort={toggleSort}
                    filter={filters.payment_mode}
                    onFilter={setFilter("payment_mode")}
                    options={paymentModeOptions}
                  />
                  <Th
                    label="Last Loan Event"
                    sortKey="last_event_note"
                    sort={sort}
                    onSort={toggleSort}
                    filter={filters.last_event_note}
                    onFilter={setFilter("last_event_note")}
                    options={eventNoteOptions}
                  />
                  <Th
                    label="Event Date"
                    sortKey="last_event_date"
                    sort={sort}
                    onSort={toggleSort}
                    filter={filters.last_event_date}
                    onFilter={setFilter("last_event_date")}
                  />
                  <th className="px-4 py-3 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody>
                {isLoading && (
                  <tr>
                    <td colSpan={12} className="py-10 text-center text-muted-foreground">Loading…</td>
                  </tr>
                )}
                {!isLoading && !filtered.length && (
                  <tr>
                    <td colSpan={12} className="py-10 text-center text-muted-foreground">
                      No customers match your filters
                    </td>
                  </tr>
                )}
                {filtered.slice(0, 500).map((r) => {
                  const isLast = r.loan_no === lastVisitedLoan;
                  return (
                  <tr
                    key={r.loan_no}
                    ref={isLast ? highlightRef : undefined}
                    className={`border-t hover:bg-muted/30 ${r.removed_from_latest_upload ? "opacity-60" : ""} ${isLast ? "bg-primary/10" : ""}`}
                  >

                    <td className="px-4 py-3">
                      <Link
                        to="/customers/$loanNo"
                        params={{ loanNo: r.loan_no }}
                        className="font-medium text-foreground hover:text-primary truncate block max-w-[260px]"
                      >
                        {r.borrower_name ?? "—"}
                      </Link>
                      {r.removed_from_latest_upload && (
                        <span className="text-[10px] text-muted-foreground">Not in latest upload</span>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs">{r.loan_no}</td>
                    <td className="px-4 py-3 font-mono text-xs">{r.phone_no ?? "—"}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{fmtOMR(r.total_past_due)}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{r.pdays ?? "—"}</td>
                    <td className="px-4 py-3">
                      <span className="text-xs">{r.loan_status ?? "—"}</span>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-block px-2 py-0.5 rounded text-xs capitalize ${STATUS_BADGE[r.collection_status] ?? ""}`}
                      >
                        {r.collection_status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {r.agreed_payment_date ? (
                        <span className="font-medium text-foreground">{fmtDate(r.agreed_payment_date)}</span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {r.payment_mode ? <span>{r.payment_mode}</span> : <span className="text-muted-foreground">—</span>}
                    </td>
                    <td className="px-4 py-3 text-xs w-[320px] max-w-[320px] align-top">
                      {r.last_event_note ? (
                        <span className="block whitespace-pre-wrap break-words leading-relaxed" dir="auto">
                          {r.last_event_note}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">{fmtDate(r.last_event_date)}</td>
                    <td className="px-4 py-3 text-right">
                      <Button asChild size="sm" variant="ghost">
                        <Link to="/customers/$loanNo" params={{ loanNo: r.loan_no }}>
                          <MessageCircle className="size-4" /> Open
                        </Link>
                      </Button>
                    </td>
                  </tr>
                  );
                })}

              </tbody>
            </table>
            {filtered.length > 500 && (
              <div className="p-3 text-xs text-center text-muted-foreground border-t">
                Showing 500 of {fmtInt(filtered.length)} — narrow filters or export to see all
              </div>
            )}
          </div>
        </Card>
      </PageBody>
    </>
  );
}

function Th({
  label,
  sortKey,
  sort,
  onSort,
  filter,
  onFilter,
  options,
  align,
}: {
  label: string;
  sortKey: SortKey;
  sort: { key: SortKey; dir: "asc" | "desc" };
  onSort: (k: SortKey) => void;
  filter: ColumnFilter;
  onFilter: (f: ColumnFilter) => void;
  options?: string[];
  align?: "right";
}) {
  return (
    <th className={`px-4 py-3 font-medium ${align === "right" ? "text-right" : "text-left"}`}>
      <div className={`inline-flex items-center gap-0.5 ${align === "right" ? "flex-row-reverse" : ""}`}>
        <button
          onClick={() => onSort(sortKey)}
          className={`inline-flex items-center gap-1 hover:text-foreground ${sort.key === sortKey ? "text-foreground" : ""}`}
        >
          {label}
          <ArrowUpDown className="size-3" />
        </button>
        <ColumnFilterButton filter={filter} onChange={onFilter} options={options} />
      </div>
    </th>
  );
}

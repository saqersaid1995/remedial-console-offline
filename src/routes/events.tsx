import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as XLSX from "xlsx";
import { Activity as ActivityIcon, Download, Copy } from "lucide-react";
import { toast } from "sonner";
import { Checkbox } from "@/components/ui/checkbox";

const copyText = (text: string, label = "Copied") => {
  if (!text) return;
  navigator.clipboard?.writeText(text).then(
    () => toast.success(`${label}: ${text.length > 40 ? text.slice(0, 40) + "…" : text}`),
    () => toast.error("Copy failed"),
  );
};
import { PageHeader, PageBody } from "@/components/page-shell";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { localdb as supabase } from "@/lib/localdb/supabase-shim";
import { fmtDateTime } from "@/lib/collections/format";
import { getYourName } from "@/lib/settings";

export const Route = createFileRoute("/events")({
  component: EventsPage,
});

type EventRow = {
  id: string;
  date: string; // iso
  customer_name: string | null;
  loan_no: string;
  branch: string | null;
  event_type: string;
  description: string;
  officer: string | null;
  collection_status: string | null;
};

function describeActivity(a: {
  activity_type: string;
  outcome: string | null;
  channel: string | null;
  notes: string | null;
  amount: number | null;
  promised_amount: number | null;
  paid_amount: number | null;
  template_name: string | null;
}): { type: string; desc: string } {
  const outcome = a.outcome || "";
  const at = a.activity_type;
  if (at === "whatsapp" || a.channel === "whatsapp") {
    return { type: "WhatsApp Reminder", desc: a.template_name ? `Template: ${a.template_name}` : (a.notes ?? "WhatsApp message sent") };
  }
  if (/promised/i.test(outcome)) return { type: "Customer Promised Payment", desc: a.promised_amount ? `Promised ${a.promised_amount} OMR. ${a.notes ?? ""}` : (a.notes ?? outcome) };
  if (/paid|payment.*made/i.test(outcome)) return { type: a.paid_amount && a.amount && a.paid_amount < a.amount ? "Partial Payment" : "Customer Paid", desc: a.paid_amount ? `Paid ${a.paid_amount} OMR. ${a.notes ?? ""}` : (a.notes ?? outcome) };
  if (/partial/i.test(outcome)) return { type: "Partial Payment", desc: a.notes ?? outcome };
  if (/legal|escalat/i.test(outcome)) return { type: "Legal Escalation", desc: a.notes ?? outcome };
  if (/reschedul/i.test(outcome)) return { type: "Rescheduling Request", desc: a.notes ?? outcome };
  if (/visit/i.test(outcome)) return { type: "Visit Scheduled", desc: a.notes ?? outcome };
  if (/follow|callback/i.test(outcome)) return { type: "Follow-up", desc: a.notes ?? outcome };
  return { type: outcome || at, desc: a.notes ?? "" };
}

const normalizeEventText = (text: string | null | undefined) =>
  (text ?? "").replace(/\s+/g, " ").trim();

function useEvents() {
  return useQuery({
    queryKey: ["events"],
    queryFn: async (): Promise<EventRow[]> => {
      const [{ data: acts, error: e1 }, { data: cust, error: e2 }] = await Promise.all([
        supabase
          .from("activities")
          .select("id,loan_no,activity_type,outcome,channel,notes,amount,promised_amount,paid_amount,template_name,assigned_officer,created_by,created_at")
          .order("created_at", { ascending: false })
          .limit(5000),
        supabase
          .from("active_customers")
          .select("loan_no,borrower_name,branch,collection_status,last_event_date,last_event_note")
          .eq("is_active", true)
          .eq("is_deleted", false)
          .limit(5000),
      ]);
      if (e1) throw e1;
      if (e2) throw e2;

      const custMap = new Map<string, { borrower_name: string | null; branch: string | null; collection_status: string | null; last_event_date: string | null; last_event_note: string | null }>();
      ((cust ?? []) as unknown as Array<{ loan_no: string; borrower_name: string | null; branch: string | null; collection_status: string | null; last_event_date: string | null; last_event_note: string | null }>).forEach((c) => custMap.set(c.loan_no, c));

      const out: EventRow[] = [];
      const activityNotesByLoan = new Set<string>();
      ((acts ?? []) as unknown as Array<{ id: string; loan_no: string; activity_type: string; outcome: string | null; channel: string | null; notes: string | null; amount: number | null; promised_amount: number | null; paid_amount: number | null; template_name: string | null; assigned_officer: string | null; created_by: string | null; created_at: string }>).forEach((a) => {
        const c = custMap.get(a.loan_no);
        const d = describeActivity(a);
        const normalizedNote = normalizeEventText(a.notes);
        if (normalizedNote) activityNotesByLoan.add(`${a.loan_no}|${normalizedNote}`);
        out.push({
          id: a.id,
          date: a.created_at,
          customer_name: c?.borrower_name ?? null,
          loan_no: a.loan_no,
          branch: c?.branch ?? null,
          event_type: d.type,
          description: d.desc,
          officer: a.assigned_officer ?? a.created_by ?? null,
          collection_status: c?.collection_status ?? null,
        });
      });
      // Imported events from customers.last_event_*
      custMap.forEach((c, loan_no) => {
        const normalizedLastNote = normalizeEventText(c.last_event_note);
        if (c.last_event_date && c.last_event_note && !activityNotesByLoan.has(`${loan_no}|${normalizedLastNote}`)) {
          out.push({
            id: `imp-${loan_no}`,
            date: new Date(c.last_event_date).toISOString(),
            customer_name: c.borrower_name,
            loan_no,
            branch: c.branch,
            event_type: "Imported Event",
            description: c.last_event_note,
            officer: null,
            collection_status: c.collection_status,
          });
        }
      });
      out.sort((a, b) => +new Date(b.date) - +new Date(a.date));
      return out;
    },
  });
}

const startOf = (offset: "today" | "yesterday" | "week" | "month" | "all"): Date | null => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  if (offset === "today") return d;
  if (offset === "yesterday") { d.setDate(d.getDate() - 1); return d; }
  if (offset === "week") { d.setDate(d.getDate() - 7); return d; }
  if (offset === "month") { d.setMonth(d.getMonth() - 1); return d; }
  return null;
};
const endOf = (offset: "today" | "yesterday" | "week" | "month" | "all"): Date | null => {
  const d = new Date();
  d.setHours(23, 59, 59, 999);
  if (offset === "yesterday") { d.setDate(d.getDate() - 1); return d; }
  return null;
};

function useIcbsFlags() {
  return useQuery({
    queryKey: ["event_icbs_flags"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("event_icbs_flags")
        .select("event_id");
      if (error) throw error;
      return new Set(((data ?? []) as unknown as Array<{ event_id: string }>).map((r) => r.event_id));
    },
  });
}

function EventsPage() {
  const { data: events = [] } = useEvents();
  const { data: icbsSet } = useIcbsFlags();
  const qc = useQueryClient();

  // No network round-trip offline (writes hit the local DB directly), so
  // the online app's localStorage pending-op queue for handling connection
  // loss is unnecessary here — toggling a flag just writes straight through.
  const toggleIcbs = async (eventId: string, loanNo: string, on: boolean) => {
    try {
      if (on) {
        const { error } = await supabase
          .from("event_icbs_flags")
          .upsert({ event_id: eventId, loan_no: loanNo, marked_by: getYourName() }, { onConflict: "event_id" });
        if (error) throw error;
      } else {
        const { error } = await supabase.from("event_icbs_flags").delete().eq("event_id", eventId);
        if (error) throw error;
      }
      qc.invalidateQueries({ queryKey: ["event_icbs_flags"] });
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const [quick, setQuick] = useState<"today" | "yesterday" | "week" | "month" | "all" | "custom">("all");
  const [fromD, setFromD] = useState("");
  const [toD, setToD] = useState("");
  const [q, setQ] = useState("");
  const [fBranch, setFBranch] = useState("");
  const [fType, setFType] = useState("");
  const [fOfficer, setFOfficer] = useState("");
  const [fStatus, setFStatus] = useState("");

  const branches = useMemo(() => [...new Set(events.map((e) => e.branch).filter(Boolean) as string[])].sort(), [events]);
  const types = useMemo(() => [...new Set(events.map((e) => e.event_type))].sort(), [events]);
  const officers = useMemo(() => [...new Set(events.map((e) => e.officer).filter(Boolean) as string[])].sort(), [events]);
  const statuses = useMemo(() => [...new Set(events.map((e) => e.collection_status).filter(Boolean) as string[])].sort(), [events]);

  const filtered = useMemo(() => {
    let from: Date | null = null;
    let to: Date | null = null;
    if (quick === "custom") {
      from = fromD ? new Date(fromD) : null;
      to = toD ? new Date(toD + "T23:59:59") : null;
    } else if (quick !== "all") {
      from = startOf(quick);
      to = endOf(quick);
    }
    const ql = q.toLowerCase();
    return events.filter((e) => {
      const d = new Date(e.date);
      if (from && d < from) return false;
      if (to && d > to) return false;
      if (ql) {
        const blob = `${e.customer_name ?? ""} ${e.loan_no} ${e.description}`.toLowerCase();
        if (!blob.includes(ql)) return false;
      }
      if (fBranch && e.branch !== fBranch) return false;
      if (fType && e.event_type !== fType) return false;
      if (fOfficer && e.officer !== fOfficer) return false;
      if (fStatus && e.collection_status !== fStatus) return false;
      return true;
    });
  }, [events, quick, fromD, toD, q, fBranch, fType, fOfficer, fStatus]);

  const inRange = (e: EventRow, kind: "today" | "yesterday" | "week" | "month") => {
    const from = startOf(kind);
    const to = endOf(kind);
    const d = new Date(e.date);
    if (from && d < from) return false;
    if (to && d > to) return false;
    return true;
  };
  const counts = {
    today: events.filter((e) => inRange(e, "today")).length,
    yesterday: events.filter((e) => inRange(e, "yesterday")).length,
    week: events.filter((e) => inRange(e, "week")).length,
    month: events.filter((e) => inRange(e, "month")).length,
  };

  const exportXlsx = () => {
    const rows = filtered.map((e) => ({
      "Event Date": fmtDateTime(e.date),
      "Customer Name": e.customer_name ?? "",
      "Loan Number": e.loan_no,
      Branch: e.branch ?? "",
      "Event Type": e.event_type,
      Description: e.description,
      Officer: e.officer ?? "",
      "Remedial Status": e.collection_status ?? "",
    }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), "Events");
    XLSX.writeFile(wb, `remedial_events_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  return (
    <>
      <PageHeader
        title="Remedial Events"
        subtitle="All customer events and remedial activities in one view"
        actions={<Button size="sm" variant="outline" onClick={exportXlsx}><Download className="size-4" /> Export</Button>}
      />
      <PageBody>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <Kpi label="Today's events" value={counts.today} />
          <Kpi label="Yesterday's events" value={counts.yesterday} />
          <Kpi label="This week" value={counts.week} />
          <Kpi label="This month" value={counts.month} />
        </div>

        <Card className="p-4 space-y-3">
          <div className="flex flex-wrap gap-2">
            {(["today", "yesterday", "week", "month", "all", "custom"] as const).map((k) => (
              <Button key={k} size="sm" variant={quick === k ? "default" : "outline"} onClick={() => setQuick(k)}>
                {k === "all" ? "All" : k === "week" ? "This Week" : k === "month" ? "This Month" : k === "custom" ? "Custom" : k[0].toUpperCase() + k.slice(1)}
              </Button>
            ))}
            {quick === "custom" && (
              <>
                <Input type="date" className="w-40" value={fromD} onChange={(e) => setFromD(e.target.value)} />
                <Input type="date" className="w-40" value={toD} onChange={(e) => setToD(e.target.value)} />
              </>
            )}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-5 gap-2">
            <Input placeholder="Search loan / customer / notes…" value={q} onChange={(e) => setQ(e.target.value)} />
            <FilterSelect placeholder="Branch" value={fBranch} onChange={setFBranch} options={branches} />
            <FilterSelect placeholder="Event type" value={fType} onChange={setFType} options={types} />
            <FilterSelect placeholder="Officer" value={fOfficer} onChange={setFOfficer} options={officers} />
            <FilterSelect placeholder="Remedial status" value={fStatus} onChange={setFStatus} options={statuses} />
          </div>
        </Card>

        <Card className="p-0 overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-12 text-center">#</TableHead>
                <TableHead className="w-16 text-center">ICBS</TableHead>
                <TableHead>Event Date</TableHead>
                <TableHead>Customer</TableHead>
                <TableHead>Loan No</TableHead>
                <TableHead>Event Type</TableHead>
                <TableHead>Event</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.slice(0, 500).map((e, idx) => {
                const marked = (icbsSet ?? new Set()).has(e.id);
                return (
                <TableRow key={e.id} className={marked ? "bg-green-100 hover:bg-green-100/80 dark:bg-green-900/30 dark:hover:bg-green-900/40" : undefined}>
                  <TableCell className="text-center text-muted-foreground">{idx + 1}</TableCell>
                  <TableCell className="text-center">
                    <Checkbox
                      checked={marked}
                      onCheckedChange={(v) => toggleIcbs(e.id, e.loan_no, v === true)}
                      aria-label="Mark as entered in ICBS"
                    />
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{fmtDateTime(e.date)}</TableCell>
                  <TableCell>{e.customer_name ?? "—"}</TableCell>
                  <TableCell>
                    <div className="flex items-center gap-1">
                      <Link to="/customers/$loanNo" params={{ loanNo: e.loan_no }} className="font-mono text-xs text-primary hover:underline">{e.loan_no}</Link>
                      <button
                        type="button"
                        onClick={() => copyText(e.loan_no, "Loan copied")}
                        className="opacity-60 hover:opacity-100"
                        title="Copy loan number"
                      >
                        <Copy className="size-3" />
                      </button>
                    </div>
                  </TableCell>
                  <TableCell><Badge variant="outline">{e.event_type}</Badge></TableCell>
                  <TableCell className="max-w-md">
                    <div className="flex items-start gap-1">
                      <span className="truncate" title={e.description}>{e.description || "—"}</span>
                      {e.description && (
                        <button
                          type="button"
                          onClick={() => copyText(e.description, "Event copied")}
                          className="opacity-60 hover:opacity-100 shrink-0 mt-0.5"
                          title="Copy event"
                        >
                          <Copy className="size-3" />
                        </button>
                      )}
                    </div>
                  </TableCell>
                  <TableCell>{e.collection_status ?? "—"}</TableCell>
                </TableRow>
                );
              })}
              {!filtered.length && (
                <TableRow><TableCell colSpan={7} className="py-10 text-center text-muted-foreground">
                  <ActivityIcon className="size-6 mx-auto mb-2 opacity-50" /> No events match the current filters.
                </TableCell></TableRow>
              )}
            </TableBody>
          </Table>
          {filtered.length > 500 && (
            <div className="px-4 py-2 text-xs text-muted-foreground border-t">Showing first 500 of {filtered.length} events. Refine filters to narrow.</div>
          )}
        </Card>
      </PageBody>
    </>
  );
}

function Kpi({ label, value }: { label: string; value: number | string }) {
  return (
    <Card className="p-4">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-2xl font-semibold mt-1 tabular-nums">{value}</div>
    </Card>
  );
}

function FilterSelect({ placeholder, value, onChange, options }: { placeholder: string; value: string; onChange: (v: string) => void; options: string[] }) {
  return (
    <Select value={value || "__all"} onValueChange={(v) => onChange(v === "__all" ? "" : v)}>
      <SelectTrigger><SelectValue placeholder={placeholder} /></SelectTrigger>
      <SelectContent>
        <SelectItem value="__all">{placeholder}: All</SelectItem>
        {options.map((o) => <SelectItem key={o} value={o}>{o}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

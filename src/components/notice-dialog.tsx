import { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Download } from "lucide-react";
import { defaultDeadline } from "@/lib/collections/whatsapp";
import type { Customer, MessageTemplate } from "@/lib/collections/queries";
import noticeTemplateDataUri from "@/assets/notice-template.docx?url";
import PizZip from "pizzip";
import Docxtemplater from "docxtemplater";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { getYourName } from "@/lib/settings";
import { localdb as supabase } from "@/lib/localdb/supabase-shim";
import {
  SALUTATION_OPTIONS,
  closingFor,
  loadNoticeSettings,
} from "@/lib/notice-settings";

interface Props {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  customer: Customer;
}

const WRITTEN_NOTICE_OUTCOME = "Written Notice";

const fmtAmt = (n: number | null | undefined) =>
  n == null
    ? "0.000"
    : Number(n).toLocaleString("en-US", { minimumFractionDigits: 3, maximumFractionDigits: 3 });

function dataUriToArrayBuffer(uri: string): ArrayBuffer {
  const base64 = uri.slice(uri.indexOf(",") + 1);
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer as ArrayBuffer;
}

export function NoticeDialog({ open, onOpenChange, customer }: Props) {
  const today = new Date().toLocaleDateString("en-GB");
  const [date, setDate] = useState(today);
  const [name, setName] = useState(customer.borrower_name ?? "");
  const [loanNo, setLoanNo] = useState(customer.loan_no);
  const [amount, setAmount] = useState(fmtAmt(customer.total_past_due));
  const [deadlineDays, setDeadlineDays] = useState("3");
  const [deadline, setDeadline] = useState(defaultDeadline(3));
  const [salutation, setSalutation] = useState<string>(SALUTATION_OPTIONS[0].value);
  const [managerName, setManagerName] = useState("");
  const [managerTitle, setManagerTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [autoLogEvent, setAutoLogEvent] = useState(true);
  const qc = useQueryClient();

  useEffect(() => {
    if (!open) return;
    const t = new Date().toLocaleDateString("en-GB");
    setDate(t);
    setName(customer.borrower_name ?? "");
    setLoanNo(customer.loan_no);
    setAmount(fmtAmt(customer.total_past_due));
    setDeadlineDays("3");
    setDeadline(defaultDeadline(3));
    setSalutation(SALUTATION_OPTIONS[0].value);
    loadNoticeSettings().then((s) => {
      setManagerName(s.manager_name);
      setManagerTitle(s.manager_title);
    });
  }, [open, customer]);

  useEffect(() => {
    const d = Math.max(1, Number(deadlineDays) || 3);
    setDeadline(defaultDeadline(d));
  }, [deadlineDays]);

  const buildDocxBlob = async (): Promise<Blob> => {
    // Try the per-install custom template (uploaded via Templates ->
    // Notice Letter (Word)) first, same precedence the online app had for
    // the user's per-account Supabase Storage template. Fall back to the
    // bundled default (inlined as base64 — no fetch(), works under file://).
    let buf: ArrayBuffer;
    const { data } = await supabase.storage.from("notice-templates").download("notice.docx");
    buf = data ? await data.arrayBuffer() : dataUriToArrayBuffer(noticeTemplateDataUri);
    const zip = new PizZip(buf);
    const doc = new Docxtemplater(zip, {
      delimiters: { start: "{{", end: "}}" },
      paragraphLoop: true,
      linebreaks: true,
    });
    doc.render({
      today_date: date,
      customer_name: name,
      loan_number: loanNo,
      past_due_amount: amount,
      deadline_date: deadline,
      deadline_days: String(Math.max(1, Number(deadlineDays) || 3)),
      salutation,
      closing_salutaion: closingFor(salutation),
      closing_salutation: closingFor(salutation),
      manager_name: managerName,
      manager_title: managerTitle,
    });
    return doc.getZip().generate({
      type: "blob",
      mimeType:
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });
  };

  const logWrittenNoticeEvent = async () => {
    // Find a Note/Event template linked to "Written Notice" (global to the
    // install — no owner_user_id scoping offline).
    const { data: tpls } = await supabase
      .from<MessageTemplate>("message_templates")
      .select("*")
      .eq("template_type", "note_event")
      .eq("outcome", WRITTEN_NOTICE_OUTCOME)
      .eq("is_active", true)
      .limit(1);
    const tpl = tpls?.[0] ?? null;

    const noteText = tpl?.body
      ? tpl.body
          .replaceAll("{{today_date}}", date)
          .replaceAll("{{customer_name}}", name)
          .replaceAll("{{loan_number}}", loanNo)
          .replaceAll("{{past_due_amount}}", amount)
          .replaceAll("{{deadline_date}}", deadline)
          .replaceAll("{{deadline_days}}", String(Math.max(1, Number(deadlineDays) || 3)))
      : `Customer was issued a written notice on ${date}. Deadline: ${deadline}.`;

    const nowIso = new Date().toISOString();
    const todayIso = nowIso.slice(0, 10);

    const { error: actErr } = await supabase.from("activities").insert({
      id: crypto.randomUUID(),
      loan_no: customer.loan_no,
      activity_type: "contact",
      outcome: WRITTEN_NOTICE_OUTCOME,
      channel: "notice_letter",
      notes: noteText,
      template_id: tpl?.id ?? null,
      template_name: tpl?.name ?? "Written Notice",
      template_type: "note_event",
      generated_note_text: noteText,
      final_note_text: noteText,
      created_by: getYourName(),
    });
    if (actErr) throw actErr;

    await supabase
      .from("customers")
      .update({
        last_contact_at: nowIso,
        last_outcome: WRITTEN_NOTICE_OUTCOME,
        last_event_note: noteText,
        last_event_date: todayIso,
      })
      .eq("loan_no", customer.loan_no);
  };

  const handleDownload = async () => {
    setBusy(true);
    try {
      const blob = await buildDocxBlob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `إنذار-${loanNo}.docx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);

      if (autoLogEvent) {
        try {
          await logWrittenNoticeEvent();
          toast.success("Written Notice event logged");
          qc.invalidateQueries({ queryKey: ["activities"] });
          qc.invalidateQueries({ queryKey: ["customer"] });
          qc.invalidateQueries({ queryKey: ["customers"] });
        } catch (err) {
          console.error(err);
          toast.error("Failed to log event: " + (err as Error).message);
        }
      }
    } catch (e) {
      console.error(e);
      alert("حدث خطأ أثناء إعداد الإنذار: " + (e as Error).message);
    } finally {
      setBusy(false);

    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>إعداد إنذار لسداد القسط</DialogTitle>
          <DialogDescription>
            راجع البيانات ثم نزّل ملف الإنذار بصيغة Word جاهزًا للطباعة بنفس التنسيق الرسمي.
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <Label>التاريخ</Label>
            <Input value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div>
            <Label>رقم القرض</Label>
            <Input value={loanNo} onChange={(e) => setLoanNo(e.target.value)} />
          </div>
          <div>
            <Label>صيغة المخاطبة</Label>
            <Select value={salutation} onValueChange={setSalutation}>
              <SelectTrigger dir="rtl">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SALUTATION_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.value} — {o.closing}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>الختام</Label>
            <Input value={closingFor(salutation)} disabled />
          </div>
          <div className="md:col-span-2">
            <Label>اسم العميل</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} dir="rtl" />
          </div>
          <div>
            <Label>مبلغ المتأخرات (ريال عماني)</Label>
            <Input value={amount} onChange={(e) => setAmount(e.target.value)} />
          </div>
          <div>
            <Label>المهلة (أيام عمل)</Label>
            <Input
              type="number"
              min={1}
              value={deadlineDays}
              onChange={(e) => setDeadlineDays(e.target.value)}
            />
          </div>
          <div className="md:col-span-2">
            <Label>تاريخ المهلة</Label>
            <Input value={deadline} onChange={(e) => setDeadline(e.target.value)} />
          </div>
          <div>
            <Label>المسمى الوظيفي لمعتمد الخطاب</Label>
            <Input
              value={managerTitle}
              onChange={(e) => setManagerTitle(e.target.value)}
              dir="rtl"
              placeholder="مثلاً: مدير دائرة التحصيل"
            />
          </div>
          <div>
            <Label>اسم معتمد الخطاب</Label>
            <Input
              value={managerName}
              onChange={(e) => setManagerName(e.target.value)}
              dir="rtl"
            />
          </div>
        </div>

        <DialogFooter className="flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center gap-2 text-sm" dir="ltr">
            <Switch
              id="auto-log-notice"
              checked={autoLogEvent}
              onCheckedChange={setAutoLogEvent}
            />
            <Label htmlFor="auto-log-notice" className="cursor-pointer">
              Auto-log "Written Notice" event after download
            </Label>
          </div>
          <div className="flex gap-2 sm:justify-end">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              إلغاء
            </Button>
            <Button onClick={handleDownload} disabled={busy}>
              <Download className="size-4" /> {busy ? "جاري الإعداد..." : "تنزيل (Word)"}
            </Button>
          </div>
        </DialogFooter>

      </DialogContent>
    </Dialog>
  );
}

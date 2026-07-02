import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { PageHeader, PageBody } from "@/components/page-shell";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  ArrowLeft,
  MessageCircle,
  Phone,
  Wallet,
  Clock,
  Copy,
  ExternalLink,
  Pencil,
  Save,
  X,
  RotateCcw,
  Plus,
  Trash2,
  Users,
  ChevronDown,
  FileText,
} from "lucide-react";
import { NoticeDialog } from "@/components/notice-dialog";
import {
  useCustomer,
  useActivities,
  useTemplates,
  useCustomerContacts,
  type MessageTemplate,
  type CustomerContact,
  type Customer,
} from "@/lib/collections/queries";
import {
  buildVars,
  renderTemplate,
  whatsappUrl,
  normalizePhone,
  defaultDeadline,
  copyMessageAndPhone,
} from "@/lib/collections/whatsapp";
import { localdb as supabase } from "@/lib/localdb/supabase-shim";
import { getYourName } from "@/lib/settings";

// Single local user per install — no auth, no per-officer assignment.
// officerFields() replaces the online app's auth-derived identity
// (getActiveOfficer()) with the local "your name" setting.
const officerFields = () => ({ created_by: getYourName() });

import { fmtOMR, fmtDate, fmtDateTime } from "@/lib/collections/format";
import { toast } from "sonner";

export const Route = createFileRoute("/customers/$loanNo")({
  component: CustomerDetail,
});

// ---------- Outcomes & dynamic field config ----------

const OUTCOMES = [
  "Customer Notice",
  "Customer Promised Payment",
  "Legal Action",
  "No Answer",
  "Other",
  "Paid",
  "Partial Payment",
  "Written Notice",
] as const;
type Outcome = string;

const OUTCOME_TO_STATUS: Record<string, string> = {
  "Customer Notice": "contacted",
  "Customer Promised Payment": "promised",
  "Legal Action": "escalated",
  "No Answer": "contacted",
  Other: "contacted",
  Paid: "paid",
  "Partial Payment": "promised",
  "Written Notice": "contacted",
};

const hasArabicText = (value: string) => /[؀-ۿ]/.test(value);

const RELATIONSHIP_TYPES = [
  "Secondary customer number",
  "Guarantor",
  "Partner",
  "Manager",
  "Accountant",
  "Relative",
  "Other",
] as const;

// ---------- Component ----------

function CustomerDetail() {
  const { loanNo } = Route.useParams();
  const { data: customer, isLoading } = useCustomer(loanNo);
  const activities = useActivities(loanNo);
  const contacts = useCustomerContacts(loanNo);
  const templates = useTemplates(true, "whatsapp");
  const noteTemplates = useTemplates(true, "note_event");
  const qc = useQueryClient();
  const router = useRouter();
  const goBack = () => {
    if (typeof window !== "undefined" && window.history.length > 1) {
      router.history.back();
    } else {
      router.navigate({ to: "/customers" });
    }
  };

  // Remember last visited loan so list pages can highlight the row on return
  useEffect(() => {
    try { sessionStorage.setItem("last-visited-loan", loanNo); } catch { /* ignore */ }
  }, [loanNo]);



  // Communication form state
  const [outcome, setOutcome] = useState<Outcome>("No Answer");
  const [notes, setNotes] = useState("");
  const [promisedAmount, setPromisedAmount] = useState("");
  const [paidAmount, setPaidAmount] = useState("");
  const [remainingAmount, setRemainingAmount] = useState("");
  const [agreedDate, setAgreedDate] = useState("");
  const [paymentDate, setPaymentDate] = useState("");
  const [nextFollowUp, setNextFollowUp] = useState("");
  const [proposedDate, setProposedDate] = useState("");
  const [visitDate, setVisitDate] = useState("");
  const [assignedOfficer, setAssignedOfficer] = useState("");
  const [escalationDate, setEscalationDate] = useState("");
  const [legalNotes, setLegalNotes] = useState("");
  const [contactPerson, setContactPerson] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [markPrimaryInvalid, setMarkPrimaryInvalid] = useState(true);
  const [noticeOpen, setNoticeOpen] = useState(false);
  // Template-driven user inputs (filled when the active template references them)
  const [deadlineDate, setDeadlineDate] = useState("");
  const [deadlineDays, setDeadlineDays] = useState("");

  // Note/Event auto-fill state
  const [generatedNote, setGeneratedNote] = useState("");
  const [activeNoteTemplate, setActiveNoteTemplate] = useState<MessageTemplate | null>(null);
  const [pendingOutcome, setPendingOutcome] = useState<Outcome | null>(null);
  const notesDirection = activeNoteTemplate?.language === "ar" || hasArabicText(notes) ? "rtl" : "ltr";

  const resetForm = () => {
    setNotes(""); setPromisedAmount(""); setPaidAmount(""); setRemainingAmount("");
    setAgreedDate(""); setPaymentDate(""); setNextFollowUp(""); setProposedDate("");
    setVisitDate(""); setAssignedOfficer(""); setEscalationDate(""); setLegalNotes("");
    setContactPerson(""); setContactPhone(""); setMarkPrimaryInvalid(true);
    setDeadlineDate(""); setDeadlineDays("");
    setGeneratedNote(""); setActiveNoteTemplate(null);
  };

  // ---------- Note/Event template helpers ----------
  const normalizeTemplateKey = (value: string | null | undefined) =>
    (value ?? "").trim().toLowerCase();

  const findNoteTemplate = (o: Outcome): MessageTemplate | null => {
    const key = normalizeTemplateKey(o);
    return (noteTemplates.data ?? []).find((t) =>
      normalizeTemplateKey(t.outcome) === key || normalizeTemplateKey(t.name) === key,
    ) ?? null;
  };

  const renderNoteFor = (o: Outcome, tpl: MessageTemplate | null): string => {
    if (!tpl || !customer) return "";
    const dateFmt = (s: string) => (s ? new Date(s).toLocaleDateString("en-GB") : "");
    let agreed = "";
    if (o === "Customer Promised Payment") agreed = dateFmt(agreedDate);
    else if (o === "Partial Payment") agreed = dateFmt(nextFollowUp);
    else if (o === "Reschedule Requested") agreed = dateFmt(proposedDate);
    else if (o === "Requires Visit") agreed = dateFmt(visitDate);
    else if (o === "Legal Action Required") agreed = dateFmt(escalationDate);
    else if (o === "Paid") agreed = dateFmt(paymentDate);
    // Derive deadline values: prefer explicit deadlineDate, else compute from deadlineDays
    const daysNum = deadlineDays ? Number(deadlineDays) : undefined;
    const deadlineStr = deadlineDate
      ? dateFmt(deadlineDate)
      : daysNum && !Number.isNaN(daysNum)
        ? defaultDeadline(daysNum)
        : tpl.default_deadline_days
          ? defaultDeadline(tpl.default_deadline_days)
          : "";
    const effectiveDays = deadlineDate
      ? Math.max(0, Math.round((new Date(deadlineDate).getTime() - Date.now()) / 86400000))
      : daysNum ?? tpl.default_deadline_days ?? 3;
    const vars = buildVars(customer, {
      officer_name: getYourName(),
      promised_amount: promisedAmount,
      paid_amount: paidAmount,
      remaining_amount: remainingAmount,
      agreed_payment_date: agreed,
      contacted_person: contactPerson,
      contacted_phone_number: contactPhone,
      notes: legalNotes,
      deadline: deadlineStr || undefined,
      deadline_days: effectiveDays,
    });
    return renderTemplate(tpl.body, vars);
  };

  // Variables referenced inside the active template body
  const templateVars = useMemo(() => {
    if (!activeNoteTemplate?.body) return new Set<string>();
    const set = new Set<string>();
    const re = /\{\{\s*([a-zA-Z_]+)\s*\}\}/g;
    let m;
    while ((m = re.exec(activeNoteTemplate.body))) set.add(m[1]);
    return set;
  }, [activeNoteTemplate]);

  const applyOutcome = (o: Outcome) => {
    setOutcome(o);
    const tpl = findNoteTemplate(o);
    setActiveNoteTemplate(tpl);
    // Seed deadline defaults from template
    if (tpl?.default_deadline_days) {
      setDeadlineDays(String(tpl.default_deadline_days));
      setDeadlineDate("");
    }
    const rendered = renderNoteFor(o, tpl);
    setNotes(rendered);
    setGeneratedNote(rendered);
  };

  const handleOutcomeChange = (o: Outcome) => {
    if (o === outcome) return;
    const userEdited = notes.trim() !== "" && notes !== generatedNote;
    if (userEdited) {
      setPendingOutcome(o);
      return;
    }
    applyOutcome(o);
  };

  // Auto-update generated note when dependent fields change (unless the user
  // has manually edited the notes field).
  useEffect(() => {
    if (!activeNoteTemplate) return;
    const rendered = renderNoteFor(outcome, activeNoteTemplate);
    if (notes === generatedNote) {
      setNotes(rendered);
      setGeneratedNote(rendered);
    } else {
      // user edited — just keep tracking what the latest "fresh" version would be
      setGeneratedNote(rendered);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    promisedAmount, paidAmount, remainingAmount, agreedDate, paymentDate,
    nextFollowUp, proposedDate, visitDate, escalationDate, legalNotes,
    contactPerson, contactPhone, deadlineDate, deadlineDays,
    activeNoteTemplate, outcome,
  ]);

  // Auto-compute Remaining Amount = Past Due − Paid Amount (never manually entered)
  useEffect(() => {
    const pastDue = Number(customer?.total_past_due ?? 0);
    const paid = Number(paidAmount || 0);
    if (!paidAmount) {
      setRemainingAmount("");
      return;
    }
    const rem = Math.max(0, pastDue - paid);
    setRemainingAmount(rem.toFixed(3));
  }, [paidAmount, customer?.total_past_due]);



  // ---------- Phone editing ----------
  const [editingPhone, setEditingPhone] = useState(false);
  const [phoneDraft, setPhoneDraft] = useState("");
  const startEditPhone = () => {
    setPhoneDraft(customer?.phone_no ?? "");
    setEditingPhone(true);
  };

  const savePhone = useMutation({
    mutationFn: async () => {
      if (!customer) throw new Error("No customer");
      const n = normalizePhone(phoneDraft);
      if (!n.valid || !n.e164) throw new Error("Invalid Oman mobile number. Expected 8-digit local or +968 format.");
      const newPhone = `+${n.e164}`;
      const prevPhone = customer.phone_no;
      const upd = {
        phone_no: newPhone,
        phone_no_overridden: true,
        phone_no_invalid: false,
        phone_no_original: customer.phone_no_original ?? prevPhone ?? newPhone,
      };
      const { error } = await supabase.from("customers").update(upd).eq("loan_no", customer.loan_no);
      if (error) throw error;
      // Audit trail
      await supabase.from("activities").insert({
        id: crypto.randomUUID(),
        loan_no: customer.loan_no,
        activity_type: "phone_edited",
        notes: `Primary phone changed from ${prevPhone ?? "—"} to ${newPhone}`,
        ...officerFields(),
      });
    },
    onSuccess: () => {
      toast.success("Phone updated");
      setEditingPhone(false);
      qc.invalidateQueries({ queryKey: ["customer"] });
      qc.invalidateQueries({ queryKey: ["customers"] });
      qc.invalidateQueries({ queryKey: ["activities"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const resetPhone = useMutation({
    mutationFn: async () => {
      if (!customer) throw new Error("No customer");
      const original = customer.phone_no_original;
      if (!original) throw new Error("No imported number on file");
      const upd = {
        phone_no: original,
        phone_no_overridden: false,
      };
      const { error } = await supabase.from("customers").update(upd).eq("loan_no", customer.loan_no);
      if (error) throw error;
      await supabase.from("activities").insert({
        id: crypto.randomUUID(),
        loan_no: customer.loan_no,
        activity_type: "phone_reset",
        notes: `Primary phone reset to imported number (${original})`,
        ...officerFields(),
      });
    },
    onSuccess: () => {
      toast.success("Phone reset to imported number");
      setEditingPhone(false);
      qc.invalidateQueries({ queryKey: ["customer"] });
      qc.invalidateQueries({ queryKey: ["activities"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // ---------- Activity logging ----------

  const logCommunication = useMutation({
    mutationFn: async () => {
      if (!customer) throw new Error("No customer");
      // Validate required dynamic fields
      switch (outcome) {
        case "Customer Promised Payment":
          if (!agreedDate) throw new Error("Agreed Payment Date is required");
          break;
        case "Paid":
          if (!paymentDate) throw new Error("Payment Date is required");
          break;
        case "Partial Payment":
          if (!nextFollowUp) throw new Error("Next Agreed Payment Date is required");
          break;
        case "Reschedule Requested":
          if (!proposedDate) throw new Error("Proposed Date is required");
          break;
        case "Requires Visit":
          if (!visitDate) throw new Error("Visit Date is required");
          break;
        case "Legal Action Required":
          if (!escalationDate) throw new Error("Escalation Date is required");
          break;
      }

      const payload: Record<string, unknown> = {
        id: crypto.randomUUID(),
        loan_no: customer.loan_no,
        activity_type: "contact",
        outcome,
        channel: "phone",
        notes: notes || null,
        template_id: activeNoteTemplate?.id ?? null,
        template_name: activeNoteTemplate?.name ?? null,
        template_type: activeNoteTemplate ? "note_event" : null,
        generated_note_text: generatedNote || null,
        final_note_text: notes || null,
        ...officerFields(),
      };

      const num = (s: string) => (s.trim() ? Number(s) : null);

      switch (outcome) {
        case "Customer Promised Payment":
          payload.promised_amount = num(promisedAmount);
          payload.amount = num(promisedAmount);
          payload.agreed_payment_date = agreedDate;
          break;
        case "Paid":
          payload.paid_amount = num(paidAmount);
          payload.amount = num(paidAmount);
          payload.payment_date = paymentDate;
          break;
        case "Partial Payment":
          payload.paid_amount = num(paidAmount);
          payload.remaining_amount = num(remainingAmount);
          payload.amount = num(paidAmount);
          payload.next_follow_up_date = nextFollowUp;
          payload.agreed_payment_date = nextFollowUp;
          break;
        case "Reschedule Requested":
          payload.proposed_date = proposedDate;
          payload.agreed_payment_date = proposedDate;
          break;
        case "Requires Visit":
          payload.visit_date = visitDate;
          payload.assigned_officer = assignedOfficer || null;
          break;
        case "Legal Action Required":
          payload.escalation_date = escalationDate;
          payload.legal_notes = legalNotes || null;
          break;
        case "Wrong Number":
          // handled below
          break;
        case "Contacted Guarantor":
        case "Contacted Secondary Number":
          payload.contacted_person = contactPerson || null;
          payload.contacted_phone_number = contactPhone || null;
          break;
      }

      const { data: act, error: actErr } = await supabase
        .from<{ id: string }>("activities")
        .insert(payload)
        .select("id")
        .single();
      if (actErr) throw actErr;

      // Update customer master
      const nowIso = new Date().toISOString();
      const todayIso = nowIso.slice(0, 10);
      const upd: Record<string, unknown> = {
        last_contact_at: nowIso,
        last_outcome: outcome,
        collection_status: OUTCOME_TO_STATUS[outcome] ?? customer.collection_status,
      };
      if (notes && notes.trim()) {
        upd.last_event_note = notes;
        upd.last_event_date = todayIso;
      }
      if (outcome === "Customer Promised Payment") upd.agreed_payment_date = agreedDate;
      if (outcome === "Partial Payment") {
        upd.agreed_payment_date = nextFollowUp;
        const paid = num(paidAmount) ?? 0;
        const currentPd = Number(customer.total_past_due ?? 0);
        upd.total_past_due = Math.max(0, currentPd - paid);
      }
      if (outcome === "Paid") {
        upd.total_past_due = 0;
      }
      if (outcome === "Reschedule Requested") upd.agreed_payment_date = proposedDate;
      if (outcome === "Wrong Number" && markPrimaryInvalid) upd.phone_no_invalid = true;
      await supabase.from("customers").update(upd).eq("loan_no", customer.loan_no);

      // Auto-create follow-up task
      let taskTitle: string | null = null;
      let dueDate: string | null = null;
      let taskType: string | null = null;
      switch (outcome) {
        case "Customer Promised Payment":
          taskTitle = `Follow up on promised payment`;
          dueDate = agreedDate;
          taskType = "promise";
          break;
        case "Partial Payment":
          taskTitle = `Follow up on remaining payment`;
          dueDate = nextFollowUp;
          taskType = "promise";
          break;
        case "Reschedule Requested":
          taskTitle = `Follow up on rescheduled payment`;
          dueDate = proposedDate;
          taskType = "reschedule";
          break;
        case "Requires Visit":
          taskTitle = `Site visit scheduled`;
          dueDate = visitDate;
          taskType = "visit";
          break;
        case "Legal Action Required":
          taskTitle = `Legal escalation due`;
          dueDate = escalationDate;
          taskType = "legal";
          break;
      }
      if (taskTitle && dueDate) {
        await supabase.from("tasks").insert({
          id: crypto.randomUUID(),
          loan_no: customer.loan_no,
          title: taskTitle,
          due_date: dueDate,
          priority: "high",
          status: "open",
          assignee: outcome === "Requires Visit" && assignedOfficer ? assignedOfficer : getYourName(),
          activity_id: act!.id,
          task_type: taskType,
        });
      }
    },
    onSuccess: () => {
      toast.success("Activity logged");
      resetForm();
      qc.invalidateQueries({ queryKey: ["activities"] });
      qc.invalidateQueries({ queryKey: ["customer"] });
      qc.invalidateQueries({ queryKey: ["customers"] });
      qc.invalidateQueries({ queryKey: ["tasks"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // ---------- Additional contacts ----------

  const [contactDialog, setContactDialog] = useState<{
    open: boolean;
    editing: CustomerContact | null;
    name: string;
    rel: string;
    phone: string;
    notes: string;
  }>({ open: false, editing: null, name: "", rel: RELATIONSHIP_TYPES[0], phone: "", notes: "" });

  const openNewContact = () =>
    setContactDialog({ open: true, editing: null, name: "", rel: RELATIONSHIP_TYPES[0], phone: "", notes: "" });
  const openEditContact = (c: CustomerContact) =>
    setContactDialog({
      open: true,
      editing: c,
      name: c.contact_name,
      rel: c.relationship_type,
      phone: c.phone_number,
      notes: c.notes ?? "",
    });

  const saveContact = useMutation({
    mutationFn: async () => {
      const { name, rel, phone, notes: cnotes, editing } = contactDialog;
      if (!name.trim()) throw new Error("Contact name required");
      if (!phone.trim()) throw new Error("Phone number required");
      const n = normalizePhone(phone);
      const normalized = n.valid && n.e164 ? `+${n.e164}` : null;
      const payload = {
        loan_no: loanNo,
        contact_name: name.trim(),
        relationship_type: rel,
        phone_number: phone.trim(),
        normalized_phone_number: normalized,
        notes: cnotes.trim() || null,
        is_valid: n.valid,
        updated_at: new Date().toISOString(),
      };
      if (editing) {
        const { error } = await supabase
          .from("customer_contacts")
          .update(payload)
          .eq("id", editing.id);
        if (error) throw error;
      } else {
        const { created_by } = officerFields();
        const { error } = await supabase
          .from("customer_contacts")
          .insert({ ...payload, id: crypto.randomUUID(), created_by });
        if (error) throw error;
      }
    },
    onSuccess: () => {
      toast.success("Contact saved");
      setContactDialog((s) => ({ ...s, open: false }));
      qc.invalidateQueries({ queryKey: ["customer_contacts"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const [contactToDelete, setContactToDelete] = useState<CustomerContact | null>(null);
  const deleteContact = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("customer_contacts").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Contact deleted");
      setContactToDelete(null);
      qc.invalidateQueries({ queryKey: ["customer_contacts"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // ---------- WhatsApp number picker ----------

  type Recipient = {
    label: string;
    sublabel: string;
    phone: string;
    contact_id: string | null;
    contact_person: string | null;
  };
  const recipients: Recipient[] = useMemo(() => {
    const list: Recipient[] = [];
    if (customer?.phone_no) {
      list.push({
        label: "Primary customer number",
        sublabel: customer.borrower_name ?? "",
        phone: customer.phone_no,
        contact_id: null,
        contact_person: customer.borrower_name,
      });
    }
    (contacts.data ?? []).forEach((c) => {
      list.push({
        label: `${c.contact_name} · ${c.relationship_type}`,
        sublabel: c.phone_number,
        phone: c.normalized_phone_number ?? c.phone_number,
        contact_id: c.id,
        contact_person: c.contact_name,
      });
    });
    return list;
  }, [customer, contacts.data]);

  const [picker, setPicker] = useState<{ open: boolean; template: MessageTemplate | null }>({
    open: false,
    template: null,
  });
  const [composer, setComposer] = useState<{
    template: MessageTemplate | null;
    text: string;
    deadline: string;
    recipient: Recipient;
  } | null>(null);

  const safeOpenWhatsApp = (url: string): boolean => {
    try {
      const w = window.open(url, "_blank", "noopener,noreferrer");
      return !!w;
    } catch {
      return false;
    }
  };

  const proceedWithRecipient = (recipient: Recipient) => {
    const tpl = picker.template;
    setPicker({ open: false, template: null });
    if (tpl) {
      // open composer for that recipient
      if (!customer) return;
      const deadline = defaultDeadline(tpl.default_deadline_days);
      const vars = buildVars(customer, { deadline, officer_name: getYourName() });
      setComposer({ template: tpl, text: renderTemplate(tpl.body, vars), deadline, recipient });
    } else {
      // Just open chat
      openChat(recipient);
    }
  };

  const openChat = async (recipient: Recipient) => {
    if (!customer) return;
    const url = whatsappUrl(recipient.phone);
    if (!url) {
      toast.error("Invalid phone number for this recipient");
      return;
    }
    const opened = safeOpenWhatsApp(url);
    if (!opened) {
      const ok = await copyMessageAndPhone(recipient.phone);
      toast.error(ok ? "WhatsApp Web didn't open. Phone copied." : "WhatsApp Web didn't open and copy failed.");
      return;
    }
    await supabase.from("activities").insert({
      id: crypto.randomUUID(),
      loan_no: customer.loan_no,
      activity_type: "whatsapp_chat",
      channel: "whatsapp",
      contact_id: recipient.contact_id,
      contacted_phone_number: recipient.phone,
      contacted_person: recipient.contact_person,
      notes: "Opened manual WhatsApp chat",
      status: "Opened in WhatsApp",
      ...officerFields(),
    });
    qc.invalidateQueries({ queryKey: ["activities"] });
  };

  const sendComposer = async () => {
    if (!composer || !customer) return;
    const url = whatsappUrl(composer.recipient.phone, composer.text);
    if (!url) { toast.error("Invalid phone number"); return; }
    const opened = safeOpenWhatsApp(url);
    if (!opened) {
      const ok = await copyMessageAndPhone(composer.recipient.phone, composer.text);
      toast.error(ok ? "WhatsApp Web didn't open. Message & phone copied." : "WhatsApp Web didn't open and copy failed.");
      return;
    }
    await supabase.from("activities").insert({
      id: crypto.randomUUID(),
      loan_no: customer.loan_no,
      activity_type: "whatsapp_template",
      channel: "whatsapp",
      template_id: composer.template?.id ?? null,
      template_name: composer.template?.name ?? null,
      message_body: composer.text,
      contact_id: composer.recipient.contact_id,
      contacted_phone_number: composer.recipient.phone,
      contacted_person: composer.recipient.contact_person,
      status: "Opened in WhatsApp",
      notes: `Sent template: ${composer.template?.name ?? "Custom"}`,
      ...officerFields(),
    });
    toast.success("WhatsApp opened — activity logged");
    setComposer(null);
    qc.invalidateQueries({ queryKey: ["activities"] });
  };

  const copyComposer = async () => {
    if (!composer) return;
    const ok = await copyMessageAndPhone(composer.recipient.phone, composer.text);
    if (ok) toast.success("Message & phone copied"); else toast.error("Copy failed");
  };

  const reRenderComposer = (deadlineISO: string) => {
    if (!composer || !customer || !composer.template) return;
    const dt = deadlineISO ? new Date(deadlineISO).toLocaleDateString("en-GB") : composer.deadline;
    const vars = buildVars(customer, { deadline: dt, officer_name: getYourName() });
    setComposer({ ...composer, deadline: dt, text: renderTemplate(composer.template.body, vars) });
  };

  // ---------- Render ----------

  if (isLoading) return <div className="p-8 text-muted-foreground">Loading…</div>;
  if (!customer)
    return (
      <div className="p-8">
        Customer not found.{" "}
        <Link to="/customers" className="text-primary underline">Back</Link>
      </div>
    );

  return (
    <>
      <PageHeader
        title={customer.borrower_name ?? "—"}
        subtitle={`Loan ${customer.loan_no} · ${customer.branch ?? "—"} · ${customer.loan_status ?? ""}`}
        actions={
          <>
            <Button variant="outline" onClick={goBack}>
              <ArrowLeft className="size-4" /> Back
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button>
                  <MessageCircle className="size-4" /> WhatsApp <ChevronDown className="size-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64">
                <DropdownMenuItem onClick={() => setPicker({ open: true, template: null })}>
                  <ExternalLink className="size-4" /> Open WhatsApp Chat
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuLabel className="text-[11px] uppercase tracking-wide text-muted-foreground">
                  Template Messages
                </DropdownMenuLabel>
                {templates.data?.length ? (
                  templates.data.map((t) => (
                    <DropdownMenuItem key={t.id} onClick={() => setPicker({ open: true, template: t })}>
                      {t.name}
                    </DropdownMenuItem>
                  ))
                ) : (
                  <DropdownMenuItem disabled>No active templates</DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
            <Button variant="outline" onClick={() => setNoticeOpen(true)}>
              <FileText className="size-4" /> Notice
            </Button>
          </>
        }
      />
      <PageBody>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <StatBox label="Past Due" value={fmtOMR(customer.total_past_due)} icon={Wallet} accent="text-destructive bg-destructive/10" />
          <StatBox label="Outstanding" value={fmtOMR(customer.total_outstanding)} icon={Wallet} />
          <StatBox label="Days Past Due" value={String(customer.pdays ?? "—")} icon={Clock} accent="text-warning bg-warning/15" />
          <PhoneCard
            customer={customer}
            editing={editingPhone}
            phoneDraft={phoneDraft}
            setPhoneDraft={setPhoneDraft}
            onStartEdit={startEditPhone}
            onCancel={() => setEditingPhone(false)}
            onSave={() => savePhone.mutate()}
            onReset={() => resetPhone.mutate()}
            saving={savePhone.isPending || resetPhone.isPending}
          />
        </div>
        {customer.phone_no_invalid && (
          <Card className="p-3 border-destructive/40 bg-destructive/5 text-sm text-destructive">
            Primary phone is marked as invalid (Wrong Number outcome). Edit it above to set the correct number.
          </Card>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* Communication form */}
          <Card className="p-5 lg:col-span-2 space-y-4">
            <h3 className="text-sm font-semibold">Log Communication</h3>
            <div>
              <Label className="text-xs">Outcome</Label>
              <Select value={outcome} onValueChange={(v) => handleOutcomeChange(v as Outcome)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Array.from(new Set([
                    ...OUTCOMES,
                    ...(noteTemplates.data ?? [])
                      .map((t) => (t.outcome ?? "").trim())
                      .filter((o) => o.length > 0),
                    outcome,
                  ])).map((o) => <SelectItem key={o} value={o}>{o}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>

            {/* Dynamic fields */}
            {outcome === "Customer Promised Payment" && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <FieldNumber label="Promised Amount" value={promisedAmount} onChange={setPromisedAmount} />
                <FieldDate label="Agreed Payment Date *" value={agreedDate} onChange={setAgreedDate} />
              </div>
            )}
            {outcome === "Paid" && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <FieldNumber label="Paid Amount" value={paidAmount} onChange={setPaidAmount} />
                <FieldDate label="Payment Date *" value={paymentDate} onChange={setPaymentDate} />
              </div>
            )}
            {outcome === "Partial Payment" && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <FieldNumber label="Paid Amount" value={paidAmount} onChange={setPaidAmount} />
                <FieldNumber
                  label="Remaining Amount"
                  value={remainingAmount}
                  readOnly
                  hint={`Auto = Past Due (${fmtOMR(customer.total_past_due)}) − Paid`}
                />
                <FieldDate label="Next Agreed Payment Date *" value={nextFollowUp} onChange={setNextFollowUp} />
              </div>
            )}
            {outcome === "Reschedule Requested" && (
              <FieldDate label="Proposed Date *" value={proposedDate} onChange={setProposedDate} />
            )}
            {outcome === "Requires Visit" && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <FieldDate label="Visit Date *" value={visitDate} onChange={setVisitDate} />
                <div>
                  <Label className="text-xs">Assigned Officer</Label>
                  <Input value={assignedOfficer} onChange={(e) => setAssignedOfficer(e.target.value)} placeholder="Officer name" />
                </div>
              </div>
            )}
            {outcome === "Legal Action Required" && (
              <div className="space-y-3">
                <FieldDate label="Escalation Date *" value={escalationDate} onChange={setEscalationDate} />
                <div>
                  <Label className="text-xs">Legal Notes</Label>
                  <Textarea rows={3} value={legalNotes} onChange={(e) => setLegalNotes(e.target.value)} />
                </div>
              </div>
            )}
            {outcome === "Wrong Number" && (
              <div className="flex items-center gap-3 p-3 border rounded-md bg-muted/30">
                <Switch checked={markPrimaryInvalid} onCheckedChange={setMarkPrimaryInvalid} />
                <Label className="text-sm">Mark primary number as invalid</Label>
              </div>
            )}
            {(outcome === "Contacted Guarantor" || outcome === "Contacted Secondary Number") && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <Label className="text-xs">Contact Person</Label>
                  <Input value={contactPerson} onChange={(e) => setContactPerson(e.target.value)} />
                </div>
                <div>
                  <Label className="text-xs">Contact Number</Label>
                  <Input value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} />
                </div>
              </div>
            )}
            {/* Template-driven dynamic inputs (deadline, etc.) */}
            {activeNoteTemplate && (templateVars.has("deadline_date") || templateVars.has("deadline_days")) && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 p-3 rounded-md border bg-muted/30">
                {templateVars.has("deadline_date") && (
                  <FieldDate
                    label="Deadline Date *"
                    value={deadlineDate}
                    onChange={(v) => { setDeadlineDate(v); }}
                  />
                )}
                {templateVars.has("deadline_days") && (
                  <FieldNumber
                    label="Deadline (days)"
                    value={deadlineDays}
                    onChange={setDeadlineDays}
                  />
                )}
              </div>
            )}


            <div>
              <Label className="text-xs flex items-center justify-between">
                <span>Notes</span>
                <span className={`text-[11px] ${notes.length > 120 ? "text-destructive" : "text-muted-foreground"}`}>
                  {notes.length}/120
                </span>
              </Label>
              <Textarea
                rows={3}
                maxLength={120}
                dir={notesDirection}
                lang={notesDirection === "rtl" ? "ar" : "en"}
                className={notesDirection === "rtl" ? "text-right" : "text-left"}
                placeholder="Add notes about the interaction… (max 120 characters)"
                value={notes}
                onChange={(e) => setNotes(e.target.value.slice(0, 120))}
              />
            </div>

            <div className="flex justify-end">
              <Button disabled={logCommunication.isPending} onClick={() => logCommunication.mutate()}>
                <Plus className="size-4" /> Log Activity
              </Button>
            </div>
          </Card>

          {/* Loan details */}
          <Card className="p-5 space-y-3">
            <h3 className="text-sm font-semibold">Loan Details</h3>
            <Detail label="Loan Amount" value={fmtOMR(customer.loan_amount)} />
            <Detail label="Branch" value={customer.branch ?? "—"} />
            <Detail label="Product" value={customer.product ?? "—"} />
            <Detail label="Payment Mode" value={customer.payment_mode ?? "—"} />
            <Detail label="Linked Loans" value={String(customer.nb_loans ?? "—")} />
            <div className="flex flex-col gap-1 text-sm border-b pb-1.5">
              <span className="text-muted-foreground">Last Event</span>
              <div className="text-sm">
                <div className="font-medium">{fmtDate(customer.last_event_date)}</div>
                {customer.last_event_note && (
                  <div className="whitespace-pre-wrap break-words text-foreground/90 mt-1" dir="auto">
                    {customer.last_event_note}
                  </div>
                )}
              </div>
            </div>
            <Detail
              label="Agreed Payment Date"
              value={customer.agreed_payment_date ? <span className="font-medium">{fmtDate(customer.agreed_payment_date)}</span> : <span className="text-muted-foreground">—</span>}
            />
            <Detail label="Last Outcome" value={customer.last_outcome ?? "—"} />
            <Detail label="Remedial Status" value={<Badge variant="outline" className="capitalize">{customer.collection_status}</Badge>} />
          </Card>
        </div>

        {/* Additional contacts */}
        <Card className="p-5">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <Users className="size-4 text-muted-foreground" />
              <h3 className="text-sm font-semibold">Additional Contacts</h3>
              <Badge variant="outline" className="text-[10px]">{contacts.data?.length ?? 0}</Badge>
            </div>
            <Button size="sm" onClick={openNewContact}><Plus className="size-4" /> Add Contact</Button>
          </div>
          {!contacts.data?.length && (
            <p className="text-sm text-muted-foreground py-4 text-center">No additional contacts saved for this loan.</p>
          )}
          {!!contacts.data?.length && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-xs uppercase text-muted-foreground border-b">
                  <tr>
                    <th className="py-2 text-left font-medium">Name</th>
                    <th className="py-2 text-left font-medium">Relationship</th>
                    <th className="py-2 text-left font-medium">Phone</th>
                    <th className="py-2 text-left font-medium">Notes</th>
                    <th className="py-2 text-right font-medium pr-1">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {contacts.data.map((c) => (
                    <tr key={c.id} className="border-b last:border-0">
                      <td className="py-2.5 font-medium">{c.contact_name}</td>
                      <td className="py-2.5"><Badge variant="outline" className="text-[10px]">{c.relationship_type}</Badge></td>
                      <td className="py-2.5 font-mono text-xs">
                        {c.phone_number}
                        {!c.is_valid && <span className="ml-2 text-[10px] text-destructive">invalid</span>}
                      </td>
                      <td className="py-2.5 text-xs text-muted-foreground max-w-[280px] truncate">{c.notes ?? "—"}</td>
                      <td className="py-2.5 pr-1">
                        <div className="flex items-center justify-end gap-1">
                          <Button size="sm" variant="ghost" title="Open WhatsApp"
                            onClick={() => openChat({
                              label: c.contact_name, sublabel: c.relationship_type,
                              phone: c.normalized_phone_number ?? c.phone_number,
                              contact_id: c.id, contact_person: c.contact_name,
                            })}>
                            <MessageCircle className="size-4" />
                          </Button>
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button size="sm" variant="ghost" title="Send template">
                                <ExternalLink className="size-4" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="w-56">
                              <DropdownMenuLabel className="text-[11px] uppercase tracking-wide text-muted-foreground">
                                Send template to {c.contact_name}
                              </DropdownMenuLabel>
                              {templates.data?.length ? (
                                templates.data.map((t) => (
                                  <DropdownMenuItem key={t.id} onClick={() => {
                                    if (!customer) return;
                                    const deadline = defaultDeadline(t.default_deadline_days);
                                    const vars = buildVars(customer, { deadline, officer_name: getYourName() });
                                    setComposer({
                                      template: t,
                                      text: renderTemplate(t.body, vars),
                                      deadline,
                                      recipient: {
                                        label: c.contact_name,
                                        sublabel: c.relationship_type,
                                        phone: c.normalized_phone_number ?? c.phone_number,
                                        contact_id: c.id,
                                        contact_person: c.contact_name,
                                      },
                                    });
                                  }}>{t.name}</DropdownMenuItem>
                                ))
                              ) : (
                                <DropdownMenuItem disabled>No active templates</DropdownMenuItem>
                              )}
                            </DropdownMenuContent>
                          </DropdownMenu>
                          <Button size="sm" variant="ghost" title="Edit" onClick={() => openEditContact(c)}>
                            <Pencil className="size-4" />
                          </Button>
                          <Button size="sm" variant="ghost" className="text-destructive" title="Delete"
                            onClick={() => setContactToDelete(c)}>
                            <Trash2 className="size-4" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        {/* Activity timeline */}
        <Card className="p-5">
          <h3 className="text-sm font-semibold mb-3">Activity Timeline</h3>
          <div className="space-y-3 max-h-[520px] overflow-y-auto pr-2">
            {!activities.data?.length && (
              <p className="text-sm text-muted-foreground">No activities yet.</p>
            )}
            {customer.last_event_note && (
              <TimelineItem
                type="Imported"
                title={`${fmtDate(customer.last_event_date)}`}
                body={customer.last_event_note}
                date={customer.last_event_date}
              />
            )}
            {activities.data?.map((a) => (
              <TimelineItem
                key={a.id}
                type={a.channel ?? a.activity_type}
                title={a.template_name ?? a.outcome ?? a.activity_type}
                body={a.message_body ?? a.notes ?? a.legal_notes ?? undefined}
                date={a.created_at}
                amount={a.amount ?? a.promised_amount ?? a.paid_amount}
                status={a.status}
                agreedDate={a.agreed_payment_date ?? a.next_follow_up_date ?? a.proposed_date ?? a.visit_date ?? a.escalation_date ?? a.payment_date}
                contactedPhone={a.contacted_phone_number}
                contactedPerson={a.contacted_person}
                officer={a.created_by}
              />
            ))}
          </div>
        </Card>
      </PageBody>

      {/* WhatsApp number picker */}
      <Dialog open={picker.open} onOpenChange={(o) => !o && setPicker({ open: false, template: null })}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Choose number</DialogTitle>
            <DialogDescription>
              {picker.template ? `Send "${picker.template.name}" to:` : "Open WhatsApp chat with:"}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 max-h-[60vh] overflow-y-auto">
            {!recipients.length && (
              <p className="text-sm text-muted-foreground py-4 text-center">No phone numbers on file.</p>
            )}
            {recipients.map((r, i) => {
              const valid = normalizePhone(r.phone).valid;
              return (
                <button
                  key={i}
                  className="w-full text-left p-3 border rounded-md hover:bg-muted/40 disabled:opacity-50"
                  disabled={!valid}
                  onClick={() => proceedWithRecipient(r)}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-medium text-sm">{r.label}</div>
                      <div className="text-xs text-muted-foreground truncate">{r.sublabel}</div>
                    </div>
                    <div className="font-mono text-xs">{r.phone}</div>
                  </div>
                  {!valid && <div className="text-[10px] text-destructive mt-1">Invalid number — cannot send</div>}
                </button>
              );
            })}
          </div>
        </DialogContent>
      </Dialog>

      {/* Composer */}
      <Dialog open={!!composer} onOpenChange={(o) => !o && setComposer(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Send WhatsApp message</DialogTitle>
            <DialogDescription>
              Review and edit the message before opening WhatsApp. Changing the deadline re-renders the template.
            </DialogDescription>
          </DialogHeader>
          {composer && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label className="text-xs">Template</Label>
                  <Input value={composer.template?.name ?? "Custom"} readOnly className="bg-muted" />
                </div>
                <div>
                  <Label className="text-xs">Payment Deadline</Label>
                  <Input type="date" onChange={(e) => reRenderComposer(e.target.value)} />
                </div>
              </div>
              <div>
                <Label className="text-xs">Sending to</Label>
                <Input value={`${composer.recipient.label} — ${composer.recipient.phone}`} readOnly className="bg-muted" />
              </div>
              <div>
                <Label className="text-xs">Message ({composer.text.length} chars)</Label>
                <Textarea
                  rows={12}
                  value={composer.text}
                  onChange={(e) => setComposer({ ...composer, text: e.target.value })}
                  className="font-mono text-sm"
                />
              </div>
            </div>
          )}
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setComposer(null)}>Cancel</Button>
            <Button variant="outline" onClick={copyComposer}>
              <Copy className="size-4" /> Copy Message &amp; Phone
            </Button>
            <Button onClick={sendComposer}><MessageCircle className="size-4" /> Open WhatsApp</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Add / Edit contact */}
      <Dialog open={contactDialog.open} onOpenChange={(o) => setContactDialog((s) => ({ ...s, open: o }))}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{contactDialog.editing ? "Edit contact" : "Add contact"}</DialogTitle>
            <DialogDescription>
              Additional contacts are saved permanently and never overwritten by uploads.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <Label className="text-xs">Contact name *</Label>
              <Input value={contactDialog.name} onChange={(e) => setContactDialog((s) => ({ ...s, name: e.target.value }))} />
            </div>
            <div>
              <Label className="text-xs">Relationship type *</Label>
              <Select value={contactDialog.rel} onValueChange={(v) => setContactDialog((s) => ({ ...s, rel: v }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {RELATIONSHIP_TYPES.map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs">Phone number *</Label>
              <Input value={contactDialog.phone} onChange={(e) => setContactDialog((s) => ({ ...s, phone: e.target.value }))} placeholder="9XXXXXXX or +9689XXXXXXX" />
            </div>
            <div>
              <Label className="text-xs">Notes</Label>
              <Textarea rows={3} value={contactDialog.notes} onChange={(e) => setContactDialog((s) => ({ ...s, notes: e.target.value }))} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setContactDialog((s) => ({ ...s, open: false }))}>Cancel</Button>
            <Button onClick={() => saveContact.mutate()} disabled={saveContact.isPending}>
              <Save className="size-4" /> Save Contact
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!contactToDelete} onOpenChange={(o) => !o && setContactToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this contact?</AlertDialogTitle>
            <AlertDialogDescription>
              Remove <strong>{contactToDelete?.contact_name}</strong> ({contactToDelete?.relationship_type}) from this loan?
              Communication history with this contact will be preserved.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground"
              onClick={() => contactToDelete && deleteContact.mutate(contactToDelete.id)}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!pendingOutcome} onOpenChange={(o) => !o && setPendingOutcome(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Replace the current note?</AlertDialogTitle>
            <AlertDialogDescription>
              Changing the outcome will replace the current note with the selected outcome template. Continue?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (pendingOutcome) applyOutcome(pendingOutcome);
                setPendingOutcome(null);
              }}
            >
              Replace
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <NoticeDialog open={noticeOpen} onOpenChange={setNoticeOpen} customer={customer} />
    </>
  );
}

// ---------- Helpers ----------

function FieldNumber({ label, value, onChange, readOnly, hint }: { label: string; value: string; onChange?: (v: string) => void; readOnly?: boolean; hint?: string }) {
  return (
    <div>
      <Label className="text-xs">{label}</Label>
      <Input
        type="number"
        step="0.001"
        placeholder="0.000"
        value={value}
        readOnly={readOnly}
        disabled={readOnly}
        onChange={(e) => onChange?.(e.target.value)}
      />
      {hint && <div className="text-[11px] text-muted-foreground mt-1">{hint}</div>}
    </div>
  );
}
function FieldDate({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <div>
      <Label className="text-xs">{label}</Label>
      <Input type="date" value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

function PhoneCard({
  customer, editing, phoneDraft, setPhoneDraft, onStartEdit, onCancel, onSave, onReset, saving,
}: {
  customer: Customer;
  editing: boolean;
  phoneDraft: string;
  setPhoneDraft: (v: string) => void;
  onStartEdit: () => void;
  onCancel: () => void;
  onSave: () => void;
  onReset: () => void;
  saving: boolean;
}) {
  const phoneInfo = normalizePhone(customer.phone_no);
  return (
    <Card className="p-4">
      <div className="flex items-center gap-3">
        <div className={`size-10 rounded-md grid place-items-center ${
          customer.phone_no_invalid || (!phoneInfo.valid && customer.phone_no) ? "text-destructive bg-destructive/10" : "bg-primary/10 text-primary"
        }`}>
          <Phone className="size-5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-xs text-muted-foreground flex items-center gap-1">
            Phone
            {customer.phone_no_overridden && <Badge variant="outline" className="text-[9px]">edited</Badge>}
            {customer.phone_no_invalid && <Badge variant="outline" className="text-[9px] text-destructive border-destructive/40">invalid</Badge>}
          </div>
          {!editing ? (
            <div className="font-semibold tabular-nums truncate">
              {phoneInfo.valid ? phoneInfo.display : (customer.phone_no ?? "—")}
            </div>
          ) : (
            <Input
              autoFocus
              className="h-8 mt-1"
              value={phoneDraft}
              onChange={(e) => setPhoneDraft(e.target.value)}
              placeholder="9XXXXXXX or +9689XXXXXXX"
            />
          )}
        </div>
        {!editing ? (
          <Button size="sm" variant="ghost" onClick={onStartEdit} title="Edit phone"><Pencil className="size-4" /></Button>
        ) : (
          <div className="flex gap-1">
            <Button size="sm" variant="ghost" onClick={onCancel} disabled={saving}><X className="size-4" /></Button>
            <Button size="sm" onClick={onSave} disabled={saving}><Save className="size-4" /></Button>
          </div>
        )}
      </div>
      {editing && customer.phone_no_overridden && customer.phone_no_original && (
        <Button size="sm" variant="link" className="mt-2 h-auto p-0 text-xs" onClick={onReset} disabled={saving}>
          <RotateCcw className="size-3" /> Reset to imported number ({customer.phone_no_original})
        </Button>
      )}
    </Card>
  );
}

function StatBox({ label, value, icon: Icon, accent }: { label: string; value: string; icon: React.ElementType; accent?: string }) {
  return (
    <Card className="p-4 flex items-center gap-3">
      <div className={`size-10 rounded-md grid place-items-center ${accent ?? "bg-primary/10 text-primary"}`}><Icon className="size-5" /></div>
      <div className="min-w-0">
        <div className="text-xs text-muted-foreground">{label}</div>
        <div className="font-semibold tabular-nums truncate">{value}</div>
      </div>
    </Card>
  );
}

function Detail({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3 text-sm border-b last:border-0 pb-1.5">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right truncate max-w-[60%]">{value}</span>
    </div>
  );
}

function TimelineItem({
  type, title, body, date, amount, status, agreedDate, contactedPhone, contactedPerson, officer,
}: {
  type: string;
  title: string;
  body?: string;
  date: string | null;
  amount?: number | null;
  status?: string | null;
  agreedDate?: string | null;
  contactedPhone?: string | null;
  contactedPerson?: string | null;
  officer?: string | null;
}) {
  return (
    <div className="flex gap-3">
      <div className="flex flex-col items-center">
        <div className="size-2 rounded-full bg-primary mt-1.5" />
        <div className="w-px flex-1 bg-border mt-1" />
      </div>
      <div className="flex-1 pb-3">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-sm font-medium">{title}</span>
          <Badge variant="outline" className="text-[10px] capitalize">{type}</Badge>
          {status && <Badge variant="secondary" className="text-[10px]">{status}</Badge>}
          {amount != null && <Badge variant="secondary" className="text-[10px]">{fmtOMR(amount)}</Badge>}
          {agreedDate && <Badge variant="outline" className="text-[10px]">Due {fmtDate(agreedDate)}</Badge>}
        </div>
        <div className="text-xs text-muted-foreground flex flex-wrap gap-x-3">
          <span>{fmtDateTime(date)}</span>
          {officer && <span>by {officer}</span>}
          {contactedPerson && <span>contact: {contactedPerson}</span>}
          {contactedPhone && <span className="font-mono">{contactedPhone}</span>}
        </div>
        {body && <p className="text-sm mt-1 text-foreground/80 whitespace-pre-wrap line-clamp-6">{body}</p>}
      </div>
    </div>
  );
}

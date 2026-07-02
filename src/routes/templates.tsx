import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { PageHeader, PageBody } from "@/components/page-shell";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Plus, Trash2, Save, Copy } from "lucide-react";
import { useTemplates, type MessageTemplate, type TemplateType } from "@/lib/collections/queries";
import { localdb as supabase } from "@/lib/localdb/supabase-shim";
import {
  SAMPLE_CUSTOMER, SUPPORTED_VARS, buildVars, defaultDeadline,
  findUnknownVars, renderTemplate,
} from "@/lib/collections/whatsapp";
import { getYourName } from "@/lib/settings";
import { toast } from "sonner";
import { fmtDateTime } from "@/lib/collections/format";
import { NoticeTemplateManager } from "@/components/notice-template-manager";

export const Route = createFileRoute("/templates")({
  component: TemplatesPage,
});

const emptyDraft = (type: TemplateType): Partial<MessageTemplate> => ({
  name: "",
  category: type === "whatsapp" ? "custom" : "note_event",
  language: "en",
  body: type === "whatsapp"
    ? "Dear {{customer_name}},\n\n…"
    : "Communication logged on {{today_date}}.",
  default_deadline_days: 3,
  is_active: true,
  template_type: type,
  outcome: type === "note_event" ? "" : null,
});

function TemplatesPage() {
  const [tab, setTab] = useState<TemplateType | "notice_doc">("whatsapp");
  return (
    <>
      <PageHeader
        title="Templates"
        subtitle="Manage WhatsApp messages, Note/Event templates, and your Notice Word template."
      />
      <PageBody>
        <Tabs value={tab} onValueChange={(v) => setTab(v as TemplateType | "notice_doc")}>
          <TabsList>
            <TabsTrigger value="whatsapp">WhatsApp Templates</TabsTrigger>
            <TabsTrigger value="note_event">Note / Event Templates</TabsTrigger>
            <TabsTrigger value="notice_doc">Notice Letter (Word)</TabsTrigger>
          </TabsList>
          <TabsContent value="whatsapp" className="mt-4">
            <TemplatesEditor type="whatsapp" />
          </TabsContent>
          <TabsContent value="note_event" className="mt-4">
            <TemplatesEditor type="note_event" />
          </TabsContent>
          <TabsContent value="notice_doc" className="mt-4">
            <NoticeTemplateManager />
          </TabsContent>
        </Tabs>
      </PageBody>
    </>
  );
}

function TemplatesEditor({ type }: { type: TemplateType }) {
  const templates = useTemplates(false, type);
  const qc = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | "new" | null>(null);
  const [draft, setDraft] = useState<Partial<MessageTemplate>>(emptyDraft(type));

  const selected = useMemo(() => {
    if (selectedId === "new") return draft;
    return templates.data?.find((t) => t.id === selectedId) ?? null;
  }, [selectedId, templates.data, draft]);

  const editing = selectedId ? draft : null;

  const openNew = () => {
    setDraft(emptyDraft(type));
    setSelectedId("new");
  };

  const select = (t: MessageTemplate) => {
    setDraft(t);
    setSelectedId(t.id);
  };

  const save = useMutation({
    mutationFn: async () => {
      if (!draft.name?.trim()) throw new Error("Template name is required");
      if (!draft.body?.trim()) throw new Error("Message body is required");
      if (type === "note_event" && !draft.outcome?.trim()) throw new Error("Remedial action is required");
      const payload = {
        name: draft.name.trim(),
        category: draft.category ?? (type === "whatsapp" ? "custom" : "note_event"),
        language: draft.language ?? "en",
        body: draft.body,
        default_deadline_days: Number(draft.default_deadline_days ?? 3),
        is_active: draft.is_active ?? true,
        template_type: type,
        outcome: type === "note_event" ? draft.outcome ?? null : null,
        updated_by: getYourName(),
        updated_at: new Date().toISOString(),
      };
      if (selectedId === "new") {
        const { data, error } = await supabase
          .from<{ id: string }>("message_templates")
          .insert({ ...payload, id: crypto.randomUUID(), created_by: getYourName() })
          .select("id")
          .single();
        if (error) throw error;
        return data!.id;
      }
      const { error } = await supabase.from("message_templates").update(payload).eq("id", selectedId!);
      if (error) throw error;
      return selectedId!;
    },
    onSuccess: (id) => {
      toast.success("Template saved");
      qc.invalidateQueries({ queryKey: ["templates"] });
      setSelectedId(id as string);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const duplicate = useMutation({
    mutationFn: async (t: MessageTemplate) => {
      const { data, error } = await supabase
        .from<{ id: string }>("message_templates")
        .insert({
          id: crypto.randomUUID(),
          name: `${t.name} (copy)`,
          category: t.category,
          language: t.language,
          body: t.body,
          default_deadline_days: t.default_deadline_days,
          is_active: t.is_active,
          template_type: t.template_type,
          outcome: t.outcome,
          created_by: getYourName(),
          updated_by: getYourName(),
        })
        .select("id")
        .single();
      if (error) throw error;
      return data!.id;
    },
    onSuccess: () => {
      toast.success("Template duplicated");
      qc.invalidateQueries({ queryKey: ["templates"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const toggleActive = useMutation({
    mutationFn: async (t: MessageTemplate) => {
      const { error } = await supabase
        .from("message_templates")
        .update({ is_active: !t.is_active, updated_at: new Date().toISOString(), updated_by: getYourName() })
        .eq("id", t.id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["templates"] }),
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("message_templates").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Template deleted");
      qc.invalidateQueries({ queryKey: ["templates"] });
      setSelectedId(null);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const previewVars = useMemo(
    () =>
      buildVars(SAMPLE_CUSTOMER, {
        deadline: defaultDeadline(Number(editing?.default_deadline_days ?? 3)),
        promised_amount: 500,
        paid_amount: 250,
        remaining_amount: 250,
        agreed_payment_date: "10/06/2026",
        contacted_person: "Salim Al Rawahi",
        contacted_phone_number: "+96899112233",
        notes: "Sample note",
      }),
    [editing?.default_deadline_days],
  );
  const preview = useMemo(
    () => (editing?.body ? renderTemplate(editing.body, previewVars) : ""),
    [editing?.body, previewVars],
  );
  const unknown = useMemo(
    () => (editing?.body ? findUnknownVars(editing.body) : []),
    [editing?.body],
  );

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[340px,1fr] gap-4">
      <Card className="p-3 space-y-1 h-fit">
        <div className="flex items-center justify-between px-2 py-1.5">
          <div className="text-xs text-muted-foreground">
            {templates.data?.length ?? 0} templates
          </div>
          <Button size="sm" onClick={openNew}><Plus className="size-3.5" /> New</Button>
        </div>
        {templates.data?.map((t) => (
          <button
            key={t.id}
            onClick={() => select(t)}
            className={`w-full text-left px-3 py-2 rounded-md transition-colors ${
              selectedId === t.id ? "bg-primary/10 border border-primary/30" : "hover:bg-muted/50 border border-transparent"
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium truncate">{t.name}</span>
              {!t.is_active && <Badge variant="outline" className="text-[10px]">Inactive</Badge>}
            </div>
            {type === "note_event" && (
              <div className="text-[11px] text-muted-foreground truncate">{t.outcome ?? "—"}</div>
            )}
          </button>
        ))}
        {!templates.data?.length && <div className="text-sm text-muted-foreground p-3">No templates yet.</div>}
      </Card>

      {!editing ? (
        <Card className="p-10 text-center text-muted-foreground">
          Select a template to view or edit, or create a new one.
        </Card>
      ) : (
        <div className="space-y-4">
          <Card className="p-5 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="md:col-span-2">
                <Label className="text-xs">Template Name</Label>
                <Input
                  value={editing.name ?? ""}
                  onChange={(e) => setDraft({ ...editing, name: e.target.value })}
                />
              </div>
              <div>
                <Label className="text-xs">Language</Label>
                <Select
                  value={editing.language ?? "en"}
                  onValueChange={(v) => setDraft({ ...editing, language: v })}
                >
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="en">English</SelectItem>
                    <SelectItem value="ar">Arabic</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {type === "note_event" ? (
                <RemedialPicker
                  value={editing.outcome ?? ""}
                  onChange={(v) => setDraft({ ...editing, outcome: v })}
                />
              ) : (
                <div>
                  <Label className="text-xs">Default Deadline (days)</Label>
                  <Input
                    type="number"
                    value={editing.default_deadline_days ?? 3}
                    onChange={(e) => setDraft({ ...editing, default_deadline_days: Number(e.target.value) })}
                  />
                </div>
              )}
              <div className="flex items-end gap-2">
                <div className="flex items-center gap-2">
                  <Switch
                    checked={editing.is_active ?? true}
                    onCheckedChange={(v) => setDraft({ ...editing, is_active: v })}
                  />
                  <Label className="text-sm">Active</Label>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              <div>
                <Label className="text-xs mb-1.5 flex items-center justify-between">
                  <span>Template Body</span>
                  <span className="flex items-center gap-2">
                    {type === "note_event" && (
                      <span className={`text-[11px] ${(editing.body ?? "").length > 120 ? "text-destructive" : "text-muted-foreground"}`}>
                        {(editing.body ?? "").length}/120
                      </span>
                    )}
                    {unknown.length > 0 && (
                      <span className="text-[11px] text-warning">
                        Unknown vars: {unknown.map((v) => `{{${v}}}`).join(", ")}
                      </span>
                    )}
                  </span>
                </Label>
                <Textarea
                  rows={16}
                  maxLength={type === "note_event" ? 120 : undefined}
                  className="font-mono text-sm"
                  dir={editing.language === "ar" ? "rtl" : "ltr"}
                  value={editing.body ?? ""}
                  onChange={(e) => {
                    const v = type === "note_event" ? e.target.value.slice(0, 120) : e.target.value;
                    setDraft({ ...editing, body: v });
                  }}
                />
                <div className="mt-2 flex flex-wrap gap-1">
                  {SUPPORTED_VARS.map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setDraft({ ...editing, body: (editing.body ?? "") + `{{${v}}}` })}
                      className="text-[11px] px-1.5 py-0.5 rounded bg-muted hover:bg-muted/70 font-mono"
                    >
                      {`{{${v}}}`}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <Label className="text-xs mb-1.5 block">Live Preview (sample data)</Label>
                <div
                  dir={editing.language === "ar" ? "rtl" : "ltr"}
                  className="rounded-md border bg-muted/30 p-3 whitespace-pre-wrap text-sm min-h-[360px]"
                >
                  {preview || <span className="text-muted-foreground">Start typing to preview…</span>}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between pt-3 border-t">
              <div className="text-xs text-muted-foreground">
                {selectedId !== "new" && selected && "id" in (selected as object) ? (
                  <>Updated {fmtDateTime((selected as MessageTemplate).updated_at)}</>
                ) : (
                  "New template"
                )}
              </div>
              <div className="flex gap-2 flex-wrap">
                {selectedId !== "new" && selected && (
                  <Button variant="outline" onClick={() => duplicate.mutate(selected as MessageTemplate)}>
                    <Copy className="size-4" /> Duplicate
                  </Button>
                )}
                {selectedId !== "new" && (
                  <AlertDialog>
                    <AlertDialogTrigger asChild>
                      <Button variant="outline" className="text-destructive"><Trash2 className="size-4" /> Delete</Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>Delete this template?</AlertDialogTitle>
                        <AlertDialogDescription>
                          This action cannot be undone. Historical activity logs that reference this template are preserved.
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>Cancel</AlertDialogCancel>
                        <AlertDialogAction onClick={() => remove.mutate(selectedId as string)} className="bg-destructive text-destructive-foreground">
                          Delete
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                )}
                {selectedId !== "new" && selected && (
                  <Button variant="outline" onClick={() => toggleActive.mutate(selected as MessageTemplate)}>
                    {(selected as MessageTemplate).is_active ? "Deactivate" : "Activate"}
                  </Button>
                )}
                <Button onClick={() => save.mutate()} disabled={save.isPending}>
                  <Save className="size-4" /> Save Template
                </Button>
              </div>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}

const REMEDIAL_PRESETS = [
  "Customer Notice",
  "Customer Promised Payment",
  "Legal Action",
  "No Answer",
  "Other",
  "Paid",
  "Partial Payment",
  "Written Notice",
] as const;

function RemedialPicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const isPreset = (REMEDIAL_PRESETS as readonly string[]).includes(value);
  const isCustomMode = value !== "" && !isPreset;
  const [custom, setCustom] = useState(isCustomMode);
  const selectValue = custom ? "__custom__" : isPreset ? value : "";
  return (
    <div>
      <Label className="text-xs">Remedial Action</Label>
      <Select
        value={selectValue || undefined}
        onValueChange={(v) => {
          if (v === "__custom__") {
            setCustom(true);
            onChange("");
          } else {
            setCustom(false);
            onChange(v);
          }
        }}
      >
        <SelectTrigger><SelectValue placeholder="Select remedial…" /></SelectTrigger>
        <SelectContent>
          {REMEDIAL_PRESETS.map((o) => (
            <SelectItem key={o} value={o}>{o}</SelectItem>
          ))}
          <SelectItem value="__custom__">Custom…</SelectItem>
        </SelectContent>
      </Select>
      {custom && (
        <Input
          className="mt-2"
          placeholder="Enter custom remedial action"
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </div>
  );
}

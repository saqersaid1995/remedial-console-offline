import { useEffect, useState } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Upload, Download, Trash2, FileText, CheckCircle2, Save } from "lucide-react";
import { localdb as supabase } from "@/lib/localdb/supabase-shim";
import { useLocalSettings } from "@/lib/settings";
import { toast } from "sonner";
import noticeTemplateDataUri from "@/assets/notice-template.docx?url";

const NOTICE_PATH = "notice.docx";

interface FileInfo {
  name: string;
  size: number;
  updated_at: string | null;
}

// Variables supported inside the user's Word notice template.
const NOTICE_VARS: { key: string; en: string }[] = [
  { key: "today_date", en: "Today's date" },
  { key: "customer_name", en: "Customer name" },
  { key: "loan_number", en: "Loan number" },
  { key: "past_due_amount", en: "Past due amount (OMR)" },
  { key: "deadline_date", en: "Deadline date" },
  { key: "deadline_days", en: "Deadline (business days)" },
  { key: "salutation", en: "Salutation (Al-Afadel / Al-Fadel / Al-Fadelah)" },
  { key: "closing_salutaion", en: "Closing (Al-Muhtaramin / Al-Muhtaram / Al-Muhtaramah)" },
  { key: "manager_title", en: "Letter approver job title" },
  { key: "manager_name", en: "Letter approver name" },
];

export function NoticeTemplateManager() {
  const [info, setInfo] = useState<FileInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const { settings, update } = useLocalSettings();
  const [managerName, setManagerName] = useState("");
  const [managerTitle, setManagerTitle] = useState("");
  const [savingSettings, setSavingSettings] = useState(false);

  const refresh = async () => {
    setLoading(true);
    const { data, error } = await supabase.storage.from("notice-templates").list("", { limit: 10 });
    if (!error && data) {
      const f = data.find((d) => d.name === NOTICE_PATH);
      setInfo(f ? { name: f.name, size: f.metadata.size, updated_at: f.updated_at } : null);
    }
    setLoading(false);
  };

  useEffect(() => {
    refresh();
  }, []);

  useEffect(() => {
    setManagerName(settings.manager_name);
    setManagerTitle(settings.manager_title);
  }, [settings.manager_name, settings.manager_title]);

  const handleSaveSettings = async () => {
    setSavingSettings(true);
    try {
      await update({ manager_name: managerName, manager_title: managerTitle });
      toast.success("Approver details saved");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSavingSettings(false);
    }
  };

  const upload = async (file: File) => {
    if (!file.name.toLowerCase().endsWith(".docx")) {
      toast.error("File must be a Word document (.docx)");
      return;
    }
    setBusy(true);
    const { error } = await supabase.storage.from("notice-templates").upload(NOTICE_PATH, file, {
      upsert: true,
      contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });
    setBusy(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success("Personal template uploaded successfully");
    refresh();
  };

  const remove = async () => {
    if (!confirm("Delete your personal template? The default template will be used instead.")) return;
    setBusy(true);
    const { error } = await supabase.storage.from("notice-templates").remove([NOTICE_PATH]);
    setBusy(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success("Template deleted");
    setInfo(null);
  };

  const downloadCurrent = async () => {
    const { data, error } = await supabase.storage.from("notice-templates").download(NOTICE_PATH);
    if (error || !data) {
      toast.error("Download failed");
      return;
    }
    const url = URL.createObjectURL(data);
    const a = document.createElement("a");
    a.href = url;
    a.download = "notice-template.docx";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[1fr,360px] gap-4">
      <Card className="p-5 space-y-5">
        <div>
          <h3 className="text-base font-semibold">Notice letter template (Word)</h3>
          <p className="text-sm text-muted-foreground mt-1">
            This template is stored in this install's local database. It will be used when you
            click the "Notice" button on a loan page instead of the default template.
          </p>
        </div>

        <div className="rounded-md border bg-muted/30 p-4">
          {loading ? (
            <div className="text-sm text-muted-foreground">Loading…</div>
          ) : info ? (
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-3">
                <CheckCircle2 className="size-5 text-emerald-600" />
                <div>
                  <div className="font-medium text-sm">Personal template active</div>
                  <div className="text-xs text-muted-foreground">
                    {(info.size / 1024).toFixed(1)} KB
                    {info.updated_at &&
                      ` · last updated ${new Date(info.updated_at).toLocaleString("en-GB")}`}
                  </div>
                </div>
              </div>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" onClick={downloadCurrent}>
                  <Download className="size-4" /> Download
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="text-destructive"
                  onClick={remove}
                  disabled={busy}
                >
                  <Trash2 className="size-4" /> Delete
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-3">
              <FileText className="size-5 text-muted-foreground" />
              <div className="text-sm">
                No personal template uploaded yet — using the{" "}
                <a
                  href={noticeTemplateDataUri}
                  download="notice-template-default.docx"
                  className="text-primary underline"
                >
                  default template
                </a>
                .
              </div>
            </div>
          )}
        </div>

        <div>
          <Label htmlFor="notice-template-upload" className="text-sm">
            {info ? "Replace template" : "Upload a new template"}
          </Label>
          <div className="mt-2 flex items-center gap-2">
            <input
              id="notice-template-upload"
              type="file"
              accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              disabled={busy}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) upload(f);
                e.target.value = "";
              }}
              className="block text-sm file:mr-3 file:rounded-md file:border-0 file:bg-primary file:text-primary-foreground file:px-3 file:py-1.5 file:cursor-pointer file:hover:bg-primary/90"
            />
            <Upload className="size-4 text-muted-foreground" />
          </div>
          <p className="text-xs text-muted-foreground mt-2">
            Accepted format: .docx only. Use the same variable names shown in the
            table on the right in the form <code>{`{{variable_name}}`}</code>.
          </p>
        </div>

        <div className="border-t pt-5 space-y-3">
          <div>
            <h4 className="text-sm font-semibold">Letter approver details</h4>
            <p className="text-xs text-muted-foreground mt-1">
              Stored locally and auto-filled in the "Prepare installment notice" dialog.
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <Label className="text-xs">Job title</Label>
              <Input
                value={managerTitle}
                onChange={(e) => setManagerTitle(e.target.value)}
                placeholder="e.g. Collections Department Manager"
              />
            </div>
            <div>
              <Label className="text-xs">Approver name</Label>
              <Input
                value={managerName}
                onChange={(e) => setManagerName(e.target.value)}
              />
            </div>
          </div>
          <Button size="sm" onClick={handleSaveSettings} disabled={savingSettings}>
            <Save className="size-4" /> {savingSettings ? "Saving…" : "Save"}
          </Button>
        </div>
      </Card>

      <Card className="p-5 h-fit">
        <h3 className="text-base font-semibold mb-1">Available variables</h3>
        <p className="text-xs text-muted-foreground mb-3">
          Place these tokens inside your Word file wherever you want them filled
          automatically from customer and loan data.
        </p>
        <div className="space-y-1.5">
          {NOTICE_VARS.map((v) => (
            <div
              key={v.key}
              className="flex items-center justify-between gap-2 text-sm border rounded-md px-2.5 py-1.5"
            >
              <span className="text-muted-foreground text-xs">{v.en}</span>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(`{{${v.key}}}`);
                  toast.success("Copied");
                }}
                className="font-mono text-xs px-1.5 py-0.5 rounded bg-muted hover:bg-muted/70"
              >
                {`{{${v.key}}}`}
              </button>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}

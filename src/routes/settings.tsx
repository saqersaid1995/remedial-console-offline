import { createFileRoute } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { PageHeader, PageBody } from "@/components/page-shell";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Save, Download, Upload, Database } from "lucide-react";
import { toast } from "sonner";
import { useLocalSettings } from "@/lib/settings";
import { exportDb, replaceDb } from "@/lib/localdb/db";
import { downloadDbFile, readDbFile } from "@/lib/localdb/persistence";

export const Route = createFileRoute("/settings")({
  component: SettingsPage,
});

function SettingsPage() {
  const { settings, update } = useLocalSettings();
  const [yourName, setYourName] = useState("");
  const [saving, setSaving] = useState(false);
  const qc = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [pendingImportFile, setPendingImportFile] = useState<File | null>(null);
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);

  // Sync the input once settings load (avoid clobbering while typing).
  const [synced, setSynced] = useState(false);
  if (!synced && settings.your_name && !yourName) {
    setYourName(settings.your_name);
    setSynced(true);
  }

  const saveName = async () => {
    setSaving(true);
    try {
      await update({ your_name: yourName.trim() });
      toast.success("Saved");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      const bytes = await exportDb();
      downloadDbFile(bytes);
      toast.success("Database file downloaded");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setExporting(false);
    }
  };

  const handleImportConfirmed = async () => {
    if (!pendingImportFile) return;
    setImporting(true);
    try {
      const bytes = await readDbFile(pendingImportFile);
      await replaceDb(bytes);
      toast.success("Database restored. Reloading…");
      await qc.invalidateQueries();
      setTimeout(() => window.location.reload(), 600);
    } catch (e) {
      toast.error((e as Error).message);
      setImporting(false);
    } finally {
      setPendingImportFile(null);
    }
  };

  return (
    <>
      <PageHeader title="Settings" subtitle="Local identity and database backup — everything here stays on this machine." />
      <PageBody>
        <Card className="p-5 space-y-3 max-w-xl">
          <h3 className="text-sm font-semibold">Your name</h3>
          <p className="text-xs text-muted-foreground">
            Used as the "logged by" name on activities, notes, and message templates
            (e.g. the <code>{"{{officer_name}}"}</code> variable) — there is no login in this
            offline version, so this is just a label you set once.
          </p>
          <div className="flex items-end gap-2">
            <div className="flex-1">
              <Label className="text-xs">Name</Label>
              <Input value={yourName} onChange={(e) => setYourName(e.target.value)} placeholder="e.g. Ahmed Al Balushi" />
            </div>
            <Button onClick={saveName} disabled={saving}>
              <Save className="size-4" /> {saving ? "Saving…" : "Save"}
            </Button>
          </div>
        </Card>

        <Card className="p-5 space-y-4 max-w-xl">
          <div className="flex items-center gap-2">
            <Database className="size-4 text-muted-foreground" />
            <h3 className="text-sm font-semibold">Database backup</h3>
          </div>
          <p className="text-xs text-muted-foreground">
            All data (loans, activities, templates, your notice letter template) lives in
            one local file. It's auto-saved in this browser after every change, but browser
            storage can be cleared — export a copy regularly and keep it somewhere safe.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={handleExport} disabled={exporting}>
              <Download className="size-4" /> {exporting ? "Preparing…" : "Export / Save a copy"}
            </Button>
            <Button
              variant="outline"
              onClick={() => fileInputRef.current?.click()}
              disabled={importing}
            >
              <Upload className="size-4" /> Import / Restore from file
            </Button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".sqlite,application/x-sqlite3"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) setPendingImportFile(f);
                e.target.value = "";
              }}
            />
          </div>
        </Card>
      </PageBody>

      <AlertDialog open={!!pendingImportFile} onOpenChange={(o) => !o && setPendingImportFile(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Replace all current data?</AlertDialogTitle>
            <AlertDialogDescription>
              Importing <span className="font-mono">{pendingImportFile?.name}</span> will
              completely replace everything currently in this install (loans, activities,
              templates, settings) with the contents of that file. This cannot be undone —
              export a copy of the current data first if you want to keep it.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground"
              disabled={importing}
              onClick={handleImportConfirmed}
            >
              {importing ? "Restoring…" : "Replace and restore"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { PageHeader, PageBody } from "@/components/page-shell";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from "@/components/ui/dialog";
import { Upload, FileSpreadsheet, CheckCircle2, Loader2, Eye, Trash2, RefreshCw } from "lucide-react";
import { parseFile } from "@/lib/collections/parse";
import { localdb as supabase } from "@/lib/localdb/supabase-shim";
import { useSnapshots, type Snapshot } from "@/lib/collections/queries";
import { fmtDateTime, fmtInt, fmtOMR } from "@/lib/collections/format";
import { getYourName } from "@/lib/settings";
import { toast } from "sonner";
import { processCustomerUpload, type UploadResult } from "@/lib/localdb/upload";

export const Route = createFileRoute("/upload")({
  component: UploadPage,
});

function UploadPage() {
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<UploadResult | null>(null);
  const [showDeleted, setShowDeleted] = useState(false);
  const [viewing, setViewing] = useState<Snapshot | null>(null);
  const [toDelete, setToDelete] = useState<Snapshot | null>(null);
  const qc = useQueryClient();
  const snapshots = useSnapshots(showDeleted);

  const refreshOperationalData = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["customers"] }),
      qc.invalidateQueries({ queryKey: ["customer"] }),
      qc.invalidateQueries({ queryKey: ["snapshots"] }),
      qc.invalidateQueries({ queryKey: ["promise-to-pay"] }),
      qc.invalidateQueries({ queryKey: ["recoveries"] }),
      qc.invalidateQueries({ queryKey: ["events"] }),
    ]);
  };

  const mut = useMutation({
    mutationFn: async (f: File) => {
      const rows = await parseFile(f);
      if (!rows.length) throw new Error("No valid rows found in file");
      return processCustomerUpload({ filename: f.name, rows });
    },
    onSuccess: (res) => {
      setResult(res);
      toast.success(`Upload complete — ${res.new_count} new, ${res.updated_count} updated, ${res.removed_count} removed`);
      void refreshOperationalData();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // Deleting an upload also removes the customer rows imported by that upload
  // through a database trigger, so operational lists match the upload history.
  const deleteSnapshot = useMutation({
    mutationFn: async (snap: Snapshot) => {
      const officer = getYourName();
      const { error } = await supabase
        .from("upload_snapshots")
        .update({ is_deleted: true, deleted_at: new Date().toISOString(), deleted_by: officer })
        .eq("id", snap.id);
      if (error) throw error;
      // No server-side trigger locally — cascade the soft-delete to the
      // customer rows this upload imported (mirrors delete_customers_for_deleted_upload()).
      const { error: custErr } = await supabase
        .from("customers")
        .update({ is_deleted: true, is_active: false, deleted_at: new Date().toISOString(), deleted_by: officer, removed_from_latest_upload: true })
        .eq("upload_id", snap.id)
        .eq("is_deleted", false);
      if (custErr) throw custErr;
    },
    onSuccess: () => {
      toast.success("Upload deleted. Imported customer records were removed from active lists.");
      setToDelete(null);
      void refreshOperationalData();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const reprocess = useMutation({
    mutationFn: async (snap: Snapshot) => {
      await supabase
        .from("upload_snapshots")
        .update({ is_deleted: false, deleted_at: null, deleted_by: null })
        .eq("id", snap.id);
      toast.info("Snapshot restored in upload history. Re-upload the file to restore customer records.");
    },
    onSuccess: () => void refreshOperationalData(),
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <>
      <PageHeader title="Upload Daily Report" subtitle="Import the daily overdue loan file (.csv or .xlsx)" />
      <PageBody>
        <Card className="p-8">
          <div className="border-2 border-dashed border-border rounded-lg p-10 text-center bg-muted/20">
            <Upload className="size-10 mx-auto text-muted-foreground" />
            <h3 className="mt-3 font-semibold">Drop your file or browse</h3>
            <p className="text-sm text-muted-foreground mt-1">
              Supports CSV and Excel (.xlsx) exports from the core banking system.
            </p>
            <div className="mt-5 flex justify-center">
              <label className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-primary text-primary-foreground cursor-pointer hover:bg-primary/90 text-sm font-medium">
                <FileSpreadsheet className="size-4" />
                Choose file
                <input
                  type="file"
                  accept=".csv,.xlsx,.xls"
                  className="hidden"
                  onChange={(e) => { setFile(e.target.files?.[0] ?? null); setResult(null); }}
                />
              </label>
            </div>
            {file && (
              <div className="mt-5 flex items-center justify-center gap-3 text-sm">
                <FileSpreadsheet className="size-4 text-primary" />
                <span className="font-medium">{file.name}</span>
                <span className="text-muted-foreground">({(file.size / 1024).toFixed(1)} KB)</span>
              </div>
            )}
            {file && (
              <Button className="mt-4" disabled={mut.isPending} onClick={() => mut.mutate(file)}>
                {mut.isPending ? <><Loader2 className="size-4 animate-spin" /> Importing…</> : "Import file"}
              </Button>
            )}
          </div>

          {result && (
            <div className="mt-6 p-5 rounded-md border bg-success/5 border-success/30">
              <div className="flex items-center gap-2 text-success font-semibold">
                <CheckCircle2 className="size-5" /> Upload complete
              </div>
              <div className="mt-3 grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
                <Stat label="Rows in file" value={result.rows} />
                <Stat label="New loans added" value={result.new_count} />
                <Stat label="Existing loans updated" value={result.updated_count} />
                <Stat label="Removed from latest upload" value={result.removed_count} />
              </div>
            </div>
          )}
        </Card>

        <Card className="p-5">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold">Upload History</h3>
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <Switch checked={showDeleted} onCheckedChange={setShowDeleted} />
              <Label className="text-xs">Show deleted uploads</Label>
            </label>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-muted-foreground border-b">
                  <th className="py-2 font-medium">Date</th>
                  <th className="py-2 font-medium">File</th>
                  <th className="py-2 font-medium text-right">Rows</th>
                  <th className="py-2 font-medium text-right">Past Due</th>
                  <th className="py-2 font-medium text-right">Outstanding</th>
                  <th className="py-2 font-medium text-right">Diff</th>
                  <th className="py-2 font-medium text-right pr-2">Actions</th>
                </tr>
              </thead>
              <tbody>
                {(snapshots.data ?? []).map((s) => (
                  <tr key={s.id} className={`border-b last:border-0 ${s.is_deleted ? "opacity-60" : ""}`}>
                    <td className="py-2.5">
                      {fmtDateTime(s.uploaded_at)}
                      {s.is_deleted && <Badge variant="outline" className="ml-2 text-[10px]">Deleted</Badge>}
                    </td>
                    <td className="py-2.5 font-mono text-xs">{s.filename}</td>
                    <td className="py-2.5 text-right tabular-nums">{fmtInt(s.row_count)}</td>
                    <td className="py-2.5 text-right tabular-nums">{fmtOMR(s.total_past_due)}</td>
                    <td className="py-2.5 text-right tabular-nums">{fmtOMR(s.total_outstanding)}</td>
                    <td className="py-2.5 text-right text-xs text-muted-foreground">
                      {s.comparison ? `+${s.comparison.new_count} / −${s.comparison.removed_count}` : "—"}
                    </td>
                    <td className="py-2 text-right pr-1">
                      <div className="flex items-center justify-end gap-1">
                        <Button size="sm" variant="ghost" title="View details" onClick={() => setViewing(s)}>
                          <Eye className="size-4" />
                        </Button>
                        <Button
                          size="sm" variant="ghost" title="Restore snapshot in history"
                          disabled={!s.is_deleted || reprocess.isPending}
                          onClick={() => reprocess.mutate(s)}
                        >
                          <RefreshCw className="size-4" />
                        </Button>
                        <Button
                          size="sm" variant="ghost" title="Delete upload"
                          disabled={s.is_deleted}
                          onClick={() => setToDelete(s)}
                          className="text-destructive disabled:text-muted-foreground"
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
                {!snapshots.data?.length && (
                  <tr><td colSpan={7} className="py-8 text-center text-muted-foreground">No uploads yet</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>
      </PageBody>

      {/* View details */}
      <Dialog open={!!viewing} onOpenChange={(o) => !o && setViewing(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Upload Details</DialogTitle>
            <DialogDescription>Snapshot information and import statistics.</DialogDescription>
          </DialogHeader>
          {viewing && (
            <div className="space-y-2 text-sm">
              <Row label="File" value={<span className="font-mono">{viewing.filename}</span>} />
              <Row label="Uploaded" value={fmtDateTime(viewing.uploaded_at)} />
              <Row label="Rows" value={fmtInt(viewing.row_count)} />
              <Row label="Past Due Total" value={fmtOMR(viewing.total_past_due)} />
              <Row label="Outstanding Total" value={fmtOMR(viewing.total_outstanding)} />
              {viewing.comparison && (
                <>
                  <Row label="New loans" value={viewing.comparison.new_count} />
                  <Row label="Updated loans" value={(viewing.comparison as { updated_count?: number }).updated_count ?? "—"} />
                  <Row label="Removed from latest upload" value={viewing.comparison.removed_count} />
                </>
              )}
              {viewing.is_deleted && (
                <>
                  <Row label="Deleted" value={fmtDateTime(viewing.deleted_at)} />
                  <Row label="Deleted by" value={viewing.deleted_by ?? "—"} />
                </>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Delete confirmation */}
      <AlertDialog open={!!toDelete} onOpenChange={(o) => !o && setToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this upload and its customer rows?</AlertDialogTitle>
            <AlertDialogDescription>
              Removing <span className="font-mono">{toDelete?.filename}</span> will hide this upload from history and remove the customer rows imported by it from active lists.
              <br /><br />
              Communication history, notes, and tasks are kept for audit history. Re-upload the file if you need to restore its customer rows.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground"
              disabled={deleteSnapshot.isPending}
              onClick={() => toDelete && deleteSnapshot.mutate(toDelete)}
            >
              {deleteSnapshot.isPending ? <><Loader2 className="size-4 animate-spin" /> Deleting…</> : "Delete upload data"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="p-3 rounded-md bg-card border">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-xl font-semibold tabular-nums mt-1">{value}</div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3 border-b last:border-0 py-1.5">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right">{value}</span>
    </div>
  );
}

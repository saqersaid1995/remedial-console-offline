import { Card } from "@/components/ui/card";
import { FileText } from "lucide-react";

// Placeholder for Phase 2 so /templates compiles and is navigable end-to-end.
// Replaced in Phase 5 with the real local_files-backed docx upload/download
// manager + approver-name settings (ported from the online app's
// src/components/notice-template-manager.tsx).
export function NoticeTemplateManager() {
  return (
    <Card className="p-10 text-center text-muted-foreground">
      <FileText className="size-8 mx-auto mb-3 opacity-50" />
      Notice letter template management is wired up in a later phase.
      <br />
      The bundled default template is used for now.
    </Card>
  );
}

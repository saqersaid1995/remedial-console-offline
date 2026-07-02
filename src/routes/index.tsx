import { createFileRoute } from "@tanstack/react-router";
import { Card } from "@/components/ui/card";

export const Route = createFileRoute("/")({
  component: Dashboard,
});

// Phase 0 placeholder — replaced with the real dashboard (Promise-to-Pay,
// NPL risk, follow-up queues) in Phase 1 once the local DB layer exists.
function Dashboard() {
  return (
    <div className="p-8">
      <Card className="p-10 text-center">
        <h1 className="text-xl font-semibold">Remedial Console — Offline</h1>
        <p className="text-sm text-muted-foreground mt-2">
          Scaffold OK. Local database layer not wired up yet (Phase 1).
        </p>
      </Card>
    </div>
  );
}

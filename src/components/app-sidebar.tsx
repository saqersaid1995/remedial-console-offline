import { Link, useRouterState } from "@tanstack/react-router";
import {
  LayoutDashboard,
  Upload,
  Users,
  MessageSquare,
  Activity,
  TrendingDown,
  Settings as SettingsIcon,
  Landmark,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useLocalSettings } from "@/lib/settings";

// Ported from the online app's app-sidebar.tsx with the login/role system
// removed entirely: no isAdmin/adminOnly filtering, no /users nav item, no
// sign-out button (there's no session to sign out of). /upload and
// /settings are both always visible now instead of gated.
type Item = { to: string; label: string; icon: typeof LayoutDashboard };

const items: Item[] = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard },
  { to: "/customers", label: "Customers", icon: Users },
  { to: "/events", label: "Remedial Events", icon: Activity },
  { to: "/recovered", label: "Recovered Loans", icon: TrendingDown },
  { to: "/templates", label: "Templates", icon: MessageSquare },
  { to: "/upload", label: "Upload Data", icon: Upload },
  { to: "/settings", label: "Settings", icon: SettingsIcon },
];

export function AppSidebar() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const { settings } = useLocalSettings();
  return (
    <aside className="w-60 shrink-0 bg-sidebar text-sidebar-foreground border-r border-sidebar-border flex flex-col sticky top-0 h-screen self-start">
      <div className="px-5 py-5 border-b border-sidebar-border">
        <div className="flex items-center gap-2.5">
          {/* TODO: swap for the real bank logo (src/assets/bank-logo.png) once provided */}
          <div className="size-9 rounded-md bg-white grid place-items-center overflow-hidden">
            <Landmark className="size-5 text-primary" />
          </div>
          <div>
            <div className="text-sm font-semibold leading-tight">Remedial</div>
            <div className="text-[11px] text-sidebar-foreground/60 leading-tight">Offline Console</div>
          </div>
        </div>
      </div>
      <nav className="flex-1 p-3 space-y-0.5 overflow-y-auto">
        {items.map((it) => {
          const active = it.to === "/" ? pathname === "/" : pathname.startsWith(it.to);
          const Icon = it.icon;
          return (
            <Link
              key={it.to}
              to={it.to}
              className={cn(
                "flex items-center gap-3 px-3 py-2 rounded-md text-sm transition-colors",
                active
                  ? "bg-sidebar-accent text-sidebar-accent-foreground font-medium"
                  : "text-sidebar-foreground/80 hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground",
              )}
            >
              <Icon className="size-4" />
              {it.label}
            </Link>
          );
        })}
      </nav>
      <div className="p-3 border-t border-sidebar-border space-y-2">
        <div className="px-2 py-1.5 text-xs">
          <div className="font-medium text-sidebar-foreground truncate">
            {settings.your_name || "—"}
          </div>
          <div className="text-[11px] text-sidebar-foreground/60">Local install · no login</div>
        </div>
        <div className="px-2 text-[11px] text-sidebar-foreground/50">Offline v1.0</div>
      </div>
    </aside>
  );
}

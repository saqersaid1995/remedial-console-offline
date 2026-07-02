import { useQuery, useQueryClient } from "@tanstack/react-query";
import { localdb as supabase } from "@/lib/localdb/supabase-shim";

// Replaces the online app's auth-derived identity (getActiveOfficer() /
// getOfficerName() in src/lib/collections/admin.ts, src/lib/auth/session.tsx).
// Single local user per install — no login — so "who is acting" is just a
// name typed once into Settings, stored in the `settings` key/value table
// (round-trips through the same exported .sqlite file as everything else).

export type LocalSettings = {
  your_name: string;
  manager_name: string;
  manager_title: string;
};

const DEFAULTS: LocalSettings = { your_name: "", manager_name: "", manager_title: "" };

// Module-level snapshot so non-React call sites (mutation handlers that
// build an insert payload outside a component body) can read the current
// name without threading it through props — mirrors getActiveOfficer()'s
// role in the online app.
let cached: LocalSettings = DEFAULTS;

export function getYourName(): string {
  return cached.your_name.trim() || "Officer";
}

type SettingsRow = { key: string; value: string };

export async function loadSettings(): Promise<LocalSettings> {
  const { data, error } = await supabase.from<SettingsRow>("settings").select("*");
  if (error) throw error;
  const map = Object.fromEntries((data ?? []).map((r) => [r.key, r.value]));
  const merged = { ...DEFAULTS, ...map } as LocalSettings;
  cached = merged;
  return merged;
}

export function useLocalSettings() {
  const qc = useQueryClient();
  const query = useQuery({ queryKey: ["settings"], queryFn: loadSettings });

  const update = async (patch: Partial<LocalSettings>) => {
    for (const [key, value] of Object.entries(patch)) {
      const { error } = await supabase
        .from("settings")
        .upsert({ key, value: value ?? "" }, { onConflict: "key" });
      if (error) throw error;
    }
    await qc.invalidateQueries({ queryKey: ["settings"] });
  };

  return { settings: query.data ?? DEFAULTS, isLoading: query.isLoading, update };
}

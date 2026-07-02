import { loadSettings } from "@/lib/settings";

// Ported from the online app's notice-settings.ts, which stored these in a
// Supabase Storage JSON file per user. Offline there's one local install,
// and manager_name/manager_title already live in the `settings` table
// (src/lib/settings.ts) alongside everything else — this module just keeps
// the same {manager_name, manager_title} shape notice-dialog.tsx expects.

export interface NoticeSettings {
  manager_name: string;
  manager_title: string;
}

export const DEFAULT_NOTICE_SETTINGS: NoticeSettings = {
  manager_name: "",
  manager_title: "",
};

export const SALUTATION_OPTIONS = [
  { value: "الأفاضل", closing: "المحترمين" },
  { value: "الفاضل", closing: "المحترم" },
  { value: "الفاضلة", closing: "المحترمة" },
] as const;

export type SalutationValue = (typeof SALUTATION_OPTIONS)[number]["value"];

export const closingFor = (s: string): string =>
  SALUTATION_OPTIONS.find((o) => o.value === s)?.closing ?? "المحترمين";

export async function loadNoticeSettings(): Promise<NoticeSettings> {
  const s = await loadSettings();
  return { manager_name: s.manager_name, manager_title: s.manager_title };
}

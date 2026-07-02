import { useQuery } from "@tanstack/react-query";
import { localdb as supabase } from "@/lib/localdb/supabase-shim";

// Ported from the online app's src/lib/collections/queries.ts. Query keys
// no longer include a user id (single local user per install — no auth),
// and assigned_officer_*/portfolio_group fields are dropped from Customer
// (that was per-officer multi-tenancy scoping that doesn't apply offline).

export type Customer = {
  loan_no: string;
  branch: string | null;
  loan_amount: number | null;
  total_outstanding: number | null;
  product: string | null;
  phone_no: string | null;
  phone_no_original: string | null;
  phone_no_overridden: boolean;
  phone_no_invalid: boolean;
  borrower_name: string | null;
  nb_loans: number | null;
  total_past_due: number | null;
  pdays: number | null;
  payment_mode: string | null;
  loan_status: string | null;
  last_event_date: string | null;
  last_event_note: string | null;
  collection_status: string;
  last_outcome: string | null;
  priority: string;
  last_contact_at: string | null;
  next_followup_at: string | null;
  agreed_payment_date: string | null;
  first_seen_at: string;
  updated_at: string;
  upload_id: string | null;
  source_file_name: string | null;
  imported_at: string | null;
  is_active: boolean;
  is_deleted: boolean;
  removed_from_latest_upload: boolean;
  deleted_at: string | null;
  deleted_by: string | null;
};

export type Activity = {
  id: string;
  loan_no: string;
  activity_type: string;
  outcome: string | null;
  channel: string | null;
  notes: string | null;
  amount: number | null;
  template_id: string | null;
  template_name: string | null;
  message_body: string | null;
  status: string | null;
  created_by: string | null;
  created_at: string;
  contact_id: string | null;
  contacted_phone_number: string | null;
  contacted_person: string | null;
  promised_amount: number | null;
  paid_amount: number | null;
  remaining_amount: number | null;
  next_follow_up_date: string | null;
  agreed_payment_date: string | null;
  payment_date: string | null;
  visit_date: string | null;
  escalation_date: string | null;
  proposed_date: string | null;
  assigned_officer: string | null;
  legal_notes: string | null;
};

export type CustomerContact = {
  id: string;
  loan_no: string;
  contact_name: string;
  relationship_type: string;
  phone_number: string;
  normalized_phone_number: string | null;
  notes: string | null;
  is_primary: boolean;
  is_valid: boolean;
  created_at: string;
  updated_at: string;
  created_by: string | null;
};

export type Snapshot = {
  id: string;
  filename: string;
  uploaded_at: string;
  row_count: number;
  total_past_due: number;
  total_outstanding: number;
  is_deleted: boolean;
  deleted_at: string | null;
  deleted_by: string | null;
  comparison: {
    new_count: number;
    removed_count: number;
    paid_count: number;
    increased_count: number;
    decreased_count: number;
  } | null;
};

export type TemplateType = "whatsapp" | "note_event";

export type MessageTemplate = {
  id: string;
  name: string;
  category: string;
  language: string;
  body: string;
  default_deadline_days: number;
  is_active: boolean;
  template_type: TemplateType;
  outcome: string | null;
  created_by: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
};

export function useCustomers() {
  return useQuery({
    queryKey: ["customers"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from<Customer>("active_customers")
        .select("*")
        .order("total_past_due", { ascending: false, nullsFirst: false });
      if (error) throw error;
      return (data ?? []) as Customer[];
    },
  });
}

export function useCustomer(loanNo: string) {
  return useQuery({
    queryKey: ["customer", loanNo],
    queryFn: async () => {
      const { data, error } = await supabase
        .from<Customer>("active_customers")
        .select("*")
        .eq("loan_no", loanNo)
        .maybeSingle();
      if (error) throw error;
      return (data as Customer | null) ?? null;
    },
  });
}

export function useActivities(loanNo: string) {
  return useQuery({
    queryKey: ["activities", loanNo],
    queryFn: async () => {
      const { data, error } = await supabase
        .from<Activity>("activities")
        .select("*")
        .eq("loan_no", loanNo)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as Activity[];
    },
  });
}

export function useSnapshots(includeDeleted = false) {
  return useQuery({
    queryKey: ["snapshots", includeDeleted ? "all" : "active"],
    queryFn: async () => {
      let q = supabase.from<Snapshot>("upload_snapshots").select("*").order("uploaded_at", { ascending: false }).limit(50);
      if (!includeDeleted) q = q.eq("is_deleted", false);
      const { data, error } = await q;
      if (error) throw error;
      return (data ?? []) as Snapshot[];
    },
  });
}

export function useTemplates(activeOnly = false, templateType: TemplateType | "all" = "whatsapp") {
  return useQuery({
    queryKey: ["templates", templateType, activeOnly ? "active" : "all"],
    queryFn: async () => {
      let q = supabase.from<MessageTemplate>("message_templates").select("*").order("name");
      if (templateType !== "all") q = q.eq("template_type", templateType);
      if (activeOnly) q = q.eq("is_active", true);
      const { data, error } = await q;
      if (error) throw error;
      return (data ?? []) as MessageTemplate[];
    },
  });
}

export function useCustomerContacts(loanNo: string) {
  return useQuery({
    queryKey: ["customer_contacts", loanNo],
    queryFn: async () => {
      const { data, error } = await supabase
        .from<CustomerContact>("customer_contacts")
        .select("*")
        .eq("loan_no", loanNo)
        .order("created_at", { ascending: true });
      if (error) throw error;
      return (data ?? []) as CustomerContact[];
    },
  });
}

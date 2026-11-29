import type { Database } from "@/integrations/supabase/types";
import type { ToastFn } from "@/lib/adminUserProfile";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const ALLOWED_CAREER_DEMANDS = ["Very High", "High", "Medium", "Low"] as const;
export type CareerDemand = (typeof ALLOWED_CAREER_DEMANDS)[number];

export type CanonicalCareer = Database["public"]["Tables"]["careers"]["Row"];
export type CanonicalCareerInsert = Database["public"]["Tables"]["careers"]["Insert"];
export type CanonicalCareerUpdate = Database["public"]["Tables"]["careers"]["Update"];

export interface AdminCareerFormInput {
  name: string;
  category: string;
  demand: string;
  education: string;
  tagline?: string;
  overview?: string;
  salary_entry?: string;
  salary_mid?: string;
  salary_senior?: string;
  skills?: string | string[];
  entrance_exams?: string | string[];
  official_source_url?: string;
}

export interface AdminCareerSupabaseLike {
  from: (table: "careers") => {
    insert: (values: CanonicalCareerInsert) => {
      select: (cols: "*") => {
        maybeSingle: () => Promise<{ data: CanonicalCareer | null; error: { message?: string; code?: string } | null }>;
      };
    };
    update: (values: CanonicalCareerUpdate) => {
      eq: (col: "id", val: string) => {
        select: (cols: "*") => {
          maybeSingle: () => Promise<{ data: CanonicalCareer | null; error: { message?: string; code?: string } | null }>;
        };
      };
    };
    delete: () => {
      eq: (col: "id", val: string) => {
        select: (cols: "id") => {
          maybeSingle: () => Promise<{ data: { id: string } | null; error: { message?: string; code?: string } | null }>;
        };
      };
    };
  };
}

function normalizeOptionalText(val?: string): string | null {
  const trimmed = (val ?? "").trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeStringArray(val?: string | string[]): string[] | null {
  const parts = Array.isArray(val)
    ? val.map((item) => item.trim())
    : (val ?? "").split(",").map((item) => item.trim());
  const cleaned = Array.from(new Set(parts.filter(Boolean)));
  return cleaned.length > 0 ? cleaned : null;
}

export function isAllowedCareerDemand(value: string): value is CareerDemand {
  return (ALLOWED_CAREER_DEMANDS as readonly string[]).includes(value);
}

export function validateAdminCareerInput(
  input: AdminCareerFormInput
): { ok: true; payload: CanonicalCareerInsert } | { ok: false; error: string } {
  const name = input.name.trim();
  const category = input.category.trim();
  const education = input.education.trim();
  const demand = input.demand.trim();

  if (!name) return { ok: false, error: "Career name is required." };
  if (name.length > 200) return { ok: false, error: "Career name must be 200 characters or fewer." };
  if (!category) return { ok: false, error: "Career domain/category is required." };
  if (category.length > 120) return { ok: false, error: "Category must be 120 characters or fewer." };
  if (!education) return { ok: false, error: "Required education path is required." };
  if (education.length > 300) return { ok: false, error: "Education path must be 300 characters or fewer." };
  if (!isAllowedCareerDemand(demand)) {
    return {
      ok: false,
      error: `Demand must be one of: ${ALLOWED_CAREER_DEMANDS.join(", ")}.`,
    };
  }

  const officialSourceUrl = normalizeOptionalText(input.official_source_url);
  if (officialSourceUrl) {
    try {
      const parsed = new URL(officialSourceUrl);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        return { ok: false, error: "Official source URL must use https:// or http://." };
      }
    } catch {
      return { ok: false, error: "Official source URL must be a valid URL." };
    }
  }

  return {
    ok: true,
    payload: {
      name,
      category,
      demand,
      education,
      tagline: normalizeOptionalText(input.tagline),
      overview: normalizeOptionalText(input.overview),
      salary_entry: normalizeOptionalText(input.salary_entry),
      salary_mid: normalizeOptionalText(input.salary_mid),
      salary_senior: normalizeOptionalText(input.salary_senior),
      skills: normalizeStringArray(input.skills),
      entrance_exams: normalizeStringArray(input.entrance_exams),
      official_source_url: officialSourceUrl,
      last_verified_at: new Date().toISOString(),
    },
  };
}

export async function saveAdminCareer({
  editingCareerId,
  input,
  supabaseClient,
  onSaved,
  refreshCareers,
  toast,
}: {
  editingCareerId: string | null;
  input: AdminCareerFormInput;
  supabaseClient: AdminCareerSupabaseLike;
  onSaved: (career: CanonicalCareer) => void;
  refreshCareers?: () => Promise<void>;
  toast: ToastFn;
}): Promise<CanonicalCareer | null> {
  const validated = validateAdminCareerInput(input);
  if ("error" in validated) {
    toast({ title: "Validation Error", description: validated.error, variant: "destructive" });
    return null;
  }

  if (editingCareerId !== null) {
    if (!UUID_PATTERN.test(editingCareerId)) {
      toast({
        title: "Invalid Career ID",
        description: "Career record ID must be a valid UUID.",
        variant: "destructive",
      });
      return null;
    }

    const { data, error } = await supabaseClient
      .from("careers")
      .update(validated.payload)
      .eq("id", editingCareerId)
      .select("*")
      .maybeSingle();

    if (error || !data) {
      toast({
        title: "Career Update Failed",
        description:
          error?.code === "23505"
            ? "A career with this name already exists."
            : error?.message || "Permission denied or career record no longer exists.",
        variant: "destructive",
      });
      return null;
    }

    onSaved(data);
    if (refreshCareers) await refreshCareers();
    toast({ title: "Career Updated", description: data.name });
    return data;
  }

  const { data, error } = await supabaseClient
    .from("careers")
    .insert(validated.payload)
    .select("*")
    .maybeSingle();

  if (error || !data || !UUID_PATTERN.test(data.id)) {
    toast({
      title: "Career Creation Failed",
      description:
        error?.code === "23505"
          ? "A career with this name already exists."
          : error?.message || "Unable to create career record. Verify admin/editor permissions.",
      variant: "destructive",
    });
    return null;
  }

  onSaved(data);
  if (refreshCareers) await refreshCareers();
  toast({ title: "Career Added", description: data.name });
  return data;
}

export async function deleteAdminCareer({
  id,
  name,
  confirmDelete,
  supabaseClient,
  onDeleted,
  refreshCareers,
  toast,
}: {
  id: string;
  name: string;
  confirmDelete?: () => boolean;
  supabaseClient: AdminCareerSupabaseLike;
  onDeleted: (deletedId: string) => void;
  refreshCareers?: () => Promise<void>;
  toast: ToastFn;
}): Promise<boolean> {
  if (!UUID_PATTERN.test(id)) {
    toast({
      title: "Invalid Career ID",
      description: "Cannot delete a career without a valid UUID identifier.",
      variant: "destructive",
    });
    return false;
  }

  if (confirmDelete && !confirmDelete()) {
    return false;
  }

  const { data, error } = await supabaseClient
    .from("careers")
    .delete()
    .eq("id", id)
    .select("id")
    .maybeSingle();

  if (error || !data?.id) {
    toast({
      title: "Delete Failed",
      description: error?.message || "Career could not be deleted or permission was denied.",
      variant: "destructive",
    });
    return false;
  }

  onDeleted(data.id);
  if (refreshCareers) await refreshCareers();
  toast({ title: "Career Removed", description: name });
  return true;
}

import { supabase } from "@/integrations/supabase/client";
import { parseMaintenanceStatus, type MaintenanceStatus } from "@/lib/maintenancePolicy";
export const maintenanceQueryKey = ["site-maintenance-status"] as const;
export async function readMaintenanceStatus(signal?: AbortSignal): Promise<MaintenanceStatus> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  else signal?.addEventListener("abort", abort, { once: true });
  const timer = window.setTimeout(abort, 8000);
  try {
    const { data, error } = await supabase.from("site_maintenance").select("id,enabled,revision,updated_at").eq("id", 1).abortSignal(controller.signal).single();
    if (error) throw error;
    return parseMaintenanceStatus(data);
  } finally {
    window.clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}
export async function setMaintenanceStatus(enabled: boolean, expectedRevision: number): Promise<MaintenanceStatus> {
  const { data, error } = await supabase.rpc("set_site_maintenance", {p_enabled: enabled, p_expected_revision: expectedRevision});
  if (error) throw error;
  return parseMaintenanceStatus(data);
}


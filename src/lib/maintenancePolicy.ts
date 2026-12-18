export type MaintenanceStatus = { id: 1; enabled: boolean; revision: number; updated_at: string };
export const isMaintenanceExemptHost = (hostname: string) => hostname.toLowerCase() === "admin.zertainity.in";
export function parseMaintenanceStatus(value: unknown): MaintenanceStatus {
  if (!value || typeof value !== "object") throw new Error("Invalid maintenance status");
  const row = value as Record<string, unknown>;
  if (row.id !== 1 || typeof row.enabled !== "boolean" || typeof row.revision !== "number" || !Number.isSafeInteger(row.revision) || row.revision < 0 || typeof row.updated_at !== "string" || !Number.isFinite(Date.parse(row.updated_at))) throw new Error("Invalid maintenance status");
  return { id: 1, enabled: row.enabled, revision: row.revision, updated_at: row.updated_at };
}
export function publicSiteState(status: MaintenanceStatus | undefined, pending: boolean, failed: boolean): "checking" | "online" | "maintenance" | "unavailable" {
  if (status?.enabled) return "maintenance";
  if (failed) return "unavailable";
  if (status) return "online";
  return pending ? "checking" : "unavailable";
}

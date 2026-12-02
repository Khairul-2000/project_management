// Maintenance is per project (client project). Helpers shared by the pages and dashboard.
import { statusOf } from "./utils";

const nameKey = (v) => String(v || "").trim().toLowerCase();

/** All phases that belong to the maintained project. */
export function phasesOfMaintenance(record, phases) {
  return (phases || []).filter(
    (p) =>
      (record.clientProjectId && p.clientProjectId === record.clientProjectId) ||
      nameKey(p.projectName) === record.projectKey
  );
}

/** Total value of the project = sum of its phases (cancelled phases excluded). */
export function maintenanceProjectValue(record, phases) {
  return phasesOfMaintenance(record, phases)
    .filter((p) => statusOf(p) !== "cancelled")
    .reduce((s, p) => s + Number(p.price || 0), 0);
}

export function isActive(record) {
  return record?.status === "active";
}

export function isMaintainer(record, userId) {
  return (record?.members || []).some((m) => m.userId && m.userId === userId);
}

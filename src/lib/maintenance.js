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

/**
 * Was the project under maintenance during the selected month / year?
 * With no period: currently active. Otherwise: started before the period ended and
 * still active, or ended after the period started.
 */
export function activeInPeriod(record, selectedMonth = "All", selectedYear = "All") {
  if (selectedYear === "All" && selectedMonth === "All") return isActive(record);
  const year = selectedYear === "All" ? new Date().getFullYear() : Number(selectedYear);
  const start = selectedMonth === "All" ? new Date(year, 0, 1) : new Date(year, Number(selectedMonth) - 1, 1);
  const end = selectedMonth === "All" ? new Date(year + 1, 0, 1) : new Date(year, Number(selectedMonth), 1);
  const started = record.startedAt ? new Date(record.startedAt) : null;
  if (started && !Number.isNaN(started.getTime()) && started >= end) return false;
  if (isActive(record)) return true;
  const ended = record.endedAt ? new Date(record.endedAt) : null;
  return Boolean(ended && ended >= start);
}

export function isMaintainer(record, userId) {
  return (record?.members || []).some((m) => m.userId && m.userId === userId);
}

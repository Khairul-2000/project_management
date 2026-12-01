// Phase type (running / maintenance) and the issue flag.
// A phase without `phaseType` is running.

export const PHASE_TYPES = ["running", "maintenance"];

export function phaseTypeOf(phase) {
  return phase?.phaseType === "maintenance" ? "maintenance" : "running";
}

export function isMaintenance(phase) {
  return phaseTypeOf(phase) === "maintenance";
}

export function isIssue(phase) {
  return Boolean(phase?.issue && phase.issue.reason);
}

export function phaseTypeLabel(type) {
  return type === "maintenance" ? "Maintenance" : "Running";
}

/** Colors from the theme: running = delivered green, maintenance = wip amber, issue = late red. */
export function phaseTypeColor(type, colors) {
  return type === "maintenance" ? colors.wip : colors.delivered;
}

export function issueColor(colors) {
  return colors.late;
}

export function formatShortDate(value) {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleDateString(undefined, { day: "2-digit", month: "short", year: "numeric" });
}

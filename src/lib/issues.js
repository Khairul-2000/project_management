// Issue flag on a phase (set by the super admin). Maintenance is per project: see ./maintenance.js

export function isIssue(phase) {
  return Boolean(phase?.issue && phase.issue.reason);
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

import fs from "fs";
import path from "path";
import crypto from "crypto";
import { fileURLToPath } from "url";

/**
 * Standalone issues: typed by the super admin for a project (and optional phase) that is
 * not a phase in the dashboard. Issues on a real phase live on that phase (`phase.issue`).
 *
 * Record: { id, projectName, projectKey, phase, reason, flaggedBy, flaggedByName, flaggedAt, updatedAt }
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ISSUES_PATH = path.resolve(__dirname, "..", "data/issues.json");

const keyOf = (v) => String(v || "").trim().toLowerCase();

export function listIssues() {
  try {
    if (!fs.existsSync(ISSUES_PATH)) return [];
    const parsed = JSON.parse(fs.readFileSync(ISSUES_PATH, "utf8"));
    return Array.isArray(parsed?.issues) ? parsed.issues : [];
  } catch {
    return [];
  }
}

function writeIssues(issues) {
  fs.mkdirSync(path.dirname(ISSUES_PATH), { recursive: true });
  const tmp = `${ISSUES_PATH}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ issues }, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, ISSUES_PATH);
}

function clean(input) {
  const projectName = String(input.projectName || "").trim().slice(0, 200);
  const reason = String(input.reason || "").trim().slice(0, 500);
  if (!projectName) throw new Error("Type a project name");
  if (!reason) throw new Error("Give a reason for the issue");
  return { projectName, projectKey: keyOf(projectName), phase: String(input.phase || "").trim().slice(0, 200), reason };
}

export function createIssue(input, user) {
  const now = new Date().toISOString();
  const record = {
    id: `is-${crypto.randomBytes(5).toString("hex")}`,
    ...clean(input),
    flaggedBy: user.id,
    flaggedByName: user.name || user.username || "",
    flaggedAt: now,
    updatedAt: now,
  };
  writeIssues([...listIssues(), record]);
  return record;
}

export function updateIssue(id, patch) {
  const issues = listIssues();
  const record = issues.find((i) => i.id === id);
  if (!record) return null;
  Object.assign(
    record,
    clean({
      projectName: patch.projectName ?? record.projectName,
      phase: patch.phase ?? record.phase,
      reason: patch.reason ?? record.reason,
    }),
    { updatedAt: new Date().toISOString() }
  );
  writeIssues(issues);
  return record;
}

/** Resolving a standalone issue removes it (same as clearing a phase's issue). */
export function deleteIssue(id) {
  const issues = listIssues();
  const next = issues.filter((i) => i.id !== id);
  if (next.length === issues.length) return false;
  writeIssues(next);
  return true;
}

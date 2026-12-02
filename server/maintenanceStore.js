import fs from "fs";
import path from "path";
import crypto from "crypto";
import { fileURLToPath } from "url";
import { listClientProjects, projectNameKey } from "./clientProjectsStore.js";

/**
 * Maintenance is tracked per PROJECT (client project), not per phase.
 * A record can exist before its client project does (e.g. imported from the sheet for an
 * older project); it links itself once a client project with the same name key appears.
 *
 * Record:
 * {
 *   id, projectName, projectKey, clientProjectId,
 *   members: [{ userId, name }],
 *   status: "active" | "ended",
 *   startedAt: "YYYY-MM-DD", endedAt,
 *   remaining: number | null,     // amount still to collect, from the sheet note or set by super admin
 *   note,
 *   source: "manual" | "sheet",
 *   createdAt, updatedAt
 * }
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
export const MAINTENANCE_PATH = path.resolve(ROOT, "data/maintenance.json");

function emptyStore() {
  return { maintenance: [], migratedPhaseIds: [] };
}

export function readMaintenanceFile() {
  try {
    if (!fs.existsSync(MAINTENANCE_PATH)) return emptyStore();
    const parsed = JSON.parse(fs.readFileSync(MAINTENANCE_PATH, "utf8"));
    return {
      maintenance: Array.isArray(parsed?.maintenance) ? parsed.maintenance : [],
      migratedPhaseIds: Array.isArray(parsed?.migratedPhaseIds) ? parsed.migratedPhaseIds : [],
    };
  } catch {
    return emptyStore();
  }
}

export function writeMaintenanceFile(data) {
  fs.mkdirSync(path.dirname(MAINTENANCE_PATH), { recursive: true });
  const tmp = `${MAINTENANCE_PATH}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, MAINTENANCE_PATH);
  return data;
}

export function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function newId() {
  return `mt-${crypto.randomBytes(5).toString("hex")}`;
}

function cleanMembers(members) {
  const out = [];
  for (const m of members || []) {
    const userId = m?.userId ? String(m.userId) : "";
    const name = String(m?.name || "").trim();
    if (!userId && !name) continue;
    const dup = out.some((x) => (userId && x.userId === userId) || (!userId && !x.userId && x.name.toLowerCase() === name.toLowerCase()));
    if (!dup) out.push({ userId, name });
  }
  return out;
}

/** Link records to client projects by name key; returns true when something changed. */
function linkClientProjects(records) {
  const byKey = new Map(listClientProjects().map((cp) => [cp.projectNameKey || projectNameKey(cp.projectName), cp]));
  const byId = new Map(listClientProjects().map((cp) => [cp.id, cp]));
  let changed = false;
  for (const r of records) {
    if (r.clientProjectId && byId.has(r.clientProjectId)) continue;
    const cp = byKey.get(r.projectKey);
    if (cp && r.clientProjectId !== cp.id) {
      r.clientProjectId = cp.id;
      changed = true;
    }
  }
  return changed;
}

export function listMaintenance() {
  const data = readMaintenanceFile();
  if (linkClientProjects(data.maintenance)) writeMaintenanceFile(data);
  return data.maintenance;
}

export function findMaintenance(id) {
  return listMaintenance().find((r) => r.id === id) || null;
}

/** Same project = same linked client project, or the same name key. */
function findSame(records, { clientProjectId, projectKey }) {
  return (
    (clientProjectId && records.find((r) => r.clientProjectId === clientProjectId)) ||
    records.find((r) => r.projectKey === projectKey) ||
    null
  );
}

/**
 * Create a record, or merge into the existing one for the same project
 * (members are added, never removed; an ended record is reactivated).
 */
export function upsertMaintenance(input) {
  const data = readMaintenanceFile();
  const projectName = String(input.projectName || "").trim();
  if (!projectName) throw new Error("Project name is required");
  const projectKey = projectNameKey(projectName);
  const clientProjectId = input.clientProjectId ? String(input.clientProjectId) : "";
  const now = new Date().toISOString();
  const existing = findSame(data.maintenance, { clientProjectId, projectKey });

  if (existing) {
    existing.members = cleanMembers([...(existing.members || []), ...(input.members || [])]);
    if (clientProjectId) existing.clientProjectId = clientProjectId;
    if (input.remaining != null && Number.isFinite(Number(input.remaining))) existing.remaining = Number(input.remaining);
    const note = String(input.note || "").trim();
    if (note && !String(existing.note || "").includes(note)) {
      existing.note = existing.note ? `${existing.note}\n${note}` : note;
    }
    if (existing.status !== "active") {
      existing.status = "active";
      existing.endedAt = null;
    }
    existing.updatedAt = now;
    linkClientProjects([existing]);
    writeMaintenanceFile(data);
    return { record: existing, created: false };
  }

  const record = {
    id: newId(),
    projectName,
    projectKey,
    clientProjectId,
    members: cleanMembers(input.members),
    status: "active",
    startedAt: input.startedAt || todayIso(),
    endedAt: null,
    remaining: input.remaining != null && Number.isFinite(Number(input.remaining)) ? Number(input.remaining) : null,
    note: String(input.note || "").trim(),
    source: input.source === "sheet" ? "sheet" : "manual",
    createdAt: now,
    updatedAt: now,
  };
  linkClientProjects([record]);
  data.maintenance.push(record);
  writeMaintenanceFile(data);
  return { record, created: true };
}

/** Replace selected fields on a record (super admin edits, member join/leave/note). */
export function updateMaintenance(id, patch) {
  const data = readMaintenanceFile();
  const record = data.maintenance.find((r) => r.id === id);
  if (!record) return null;
  if (patch.projectName !== undefined) {
    const name = String(patch.projectName || "").trim();
    if (!name) throw new Error("Project name is required");
    record.projectName = name;
    record.projectKey = projectNameKey(name);
  }
  if (patch.clientProjectId !== undefined) record.clientProjectId = patch.clientProjectId ? String(patch.clientProjectId) : "";
  if (patch.members !== undefined) record.members = cleanMembers(patch.members);
  if (patch.note !== undefined) record.note = String(patch.note || "").trim().slice(0, 2000);
  if (patch.remaining !== undefined) {
    record.remaining = patch.remaining === null || patch.remaining === "" ? null : Number(patch.remaining);
    if (record.remaining != null && !Number.isFinite(record.remaining)) throw new Error("Remaining must be a number");
  }
  if (patch.startedAt !== undefined && patch.startedAt) record.startedAt = String(patch.startedAt).slice(0, 10);
  if (patch.status !== undefined) {
    if (patch.status !== "active" && patch.status !== "ended") throw new Error('Status must be "active" or "ended"');
    if (patch.status !== record.status) {
      record.status = patch.status;
      record.endedAt = patch.status === "ended" ? todayIso() : null;
    }
  }
  record.updatedAt = new Date().toISOString();
  if (patch.clientProjectId === undefined) linkClientProjects([record]);
  writeMaintenanceFile(data);
  return record;
}

export function deleteMaintenance(id) {
  const data = readMaintenanceFile();
  const before = data.maintenance.length;
  data.maintenance = data.maintenance.filter((r) => r.id !== id);
  if (data.maintenance.length === before) return false;
  writeMaintenanceFile(data);
  return true;
}

/**
 * One-time move of the old per-phase maintenance flag (phaseType: "maintenance")
 * into project records. Each phase is migrated once.
 */
export function migratePhaseMaintenance(phases) {
  const data = readMaintenanceFile();
  const done = new Set(data.migratedPhaseIds);
  const pending = (phases || []).filter((p) => p?.phaseType === "maintenance" && !done.has(String(p.id)));
  if (!pending.length) return 0;
  for (const p of pending) {
    const m = p.maintenance || {};
    upsertMaintenance({
      projectName: p.projectName,
      clientProjectId: p.clientProjectId || "",
      members: m.setBy ? [{ userId: m.setBy, name: m.setByName || "" }] : [],
      note: m.note || "",
      startedAt: m.startedAt,
    });
    // upsert rewrote the file; re-read before recording progress
    const fresh = readMaintenanceFile();
    fresh.migratedPhaseIds = [...new Set([...fresh.migratedPhaseIds, String(p.id)])];
    writeMaintenanceFile(fresh);
  }
  return pending.length;
}

/** userId -> Set(project keys and client project ids) for active records. */
export function activeMaintenanceByUser() {
  const map = new Map();
  for (const r of listMaintenance()) {
    if (r.status !== "active") continue;
    for (const m of r.members || []) {
      if (!m.userId) continue;
      if (!map.has(m.userId)) map.set(m.userId, []);
      map.get(m.userId).push(r);
    }
  }
  return map;
}

const personKey = (v) =>
  String(v || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/**
 * Link name-only members (e.g. imported from the sheet before their account matched)
 * to the user account with exactly the same name. Returns the number of members linked.
 */
export function linkMembersToUsers(users) {
  const byName = new Map();
  for (const u of users || []) {
    const k = personKey(u.name);
    if (!k) continue;
    byName.set(k, byName.has(k) ? null : u); // null = ambiguous, never auto-link
  }
  const data = readMaintenanceFile();
  let linked = 0;
  for (const r of data.maintenance) {
    for (const m of r.members || []) {
      if (m.userId) continue;
      const u = byName.get(personKey(m.name));
      if (!u) continue;
      m.userId = u.id;
      m.name = u.name;
      linked += 1;
    }
    if (linked) r.members = cleanMembers(r.members);
  }
  if (linked) writeMaintenanceFile(data);
  return linked;
}

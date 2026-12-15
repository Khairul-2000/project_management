// Per-user workload: running (WIP) phases and active maintenance projects.
import { DEFAULT_NAME_ALIASES, normalizePersonName } from "../../server/nameMatch.js";
import { statusOf } from "./utils";
import { isActive } from "./maintenance";

/**
 * Map of normalized name -> userId across all accounts: full names, aliases,
 * and first names when only one account has that first name.
 */
function buildNameIndex(users) {
  const index = new Map();
  for (const u of users) {
    const full = normalizePersonName(u.name);
    if (!full) continue;
    index.set(full, u.id);
    for (const alias of [...(DEFAULT_NAME_ALIASES[full] || []), ...(u.aliases || [])]) {
      const key = normalizePersonName(alias);
      if (key && !index.has(key)) index.set(key, u.id);
    }
  }
  const firstCounts = new Map();
  for (const u of users) {
    const first = normalizePersonName(u.name).split(" ")[0];
    if (first) firstCounts.set(first, (firstCounts.get(first) || 0) + 1);
  }
  for (const u of users) {
    const first = normalizePersonName(u.name).split(" ")[0];
    if (first && firstCounts.get(first) === 1 && !index.has(first)) index.set(first, u.id);
  }
  return index;
}

function resolveName(name, index) {
  const n = normalizePersonName(name);
  if (!n) return null;
  return index.get(n) || index.get(n.split(" ")[0]) || null;
}

/**
 * User ids on a list of people ({ userId?, name }). A linked userId wins;
 * otherwise the name is matched against the accounts.
 */
function userIdsOf(people, index, knownIds) {
  const ids = new Set();
  for (const m of people || []) {
    if (m?.userId && knownIds.has(String(m.userId))) {
      ids.add(String(m.userId));
      continue;
    }
    const id = resolveName(m?.name, index);
    if (id) ids.add(String(id));
  }
  return ids;
}

/** People on a phase: its team, or the sheet's member names when no team is set. */
function phasePeople(phase) {
  if (Array.isArray(phase?.teamMembers) && phase.teamMembers.length) return phase.teamMembers;
  return String(phase?.membersRaw || "")
    .split(",")
    .map((name) => ({ name: name.trim() }))
    .filter((m) => m.name);
}

/**
 * One entry per user: { user, currentPhases, maintenanceProjects }.
 * currentPhases are phases still in progress (not delivered or cancelled);
 * maintenanceProjects are maintenance records that are still active.
 */
export function buildTeamWorkload(users = [], phases = [], maintenance = []) {
  const list = (users || []).filter((u) => u?.id);
  const index = buildNameIndex(list);
  const knownIds = new Set(list.map((u) => String(u.id)));
  const byUser = new Map(list.map((u) => [String(u.id), { user: u, currentPhases: [], maintenanceProjects: [] }]));

  for (const p of phases || []) {
    if (statusOf(p) !== "wip") continue;
    for (const id of userIdsOf(phasePeople(p), index, knownIds)) byUser.get(id)?.currentPhases.push(p);
  }
  for (const r of maintenance || []) {
    if (!isActive(r)) continue;
    for (const id of userIdsOf(r.members, index, knownIds)) byUser.get(id)?.maintenanceProjects.push(r);
  }
  return [...byUser.values()];
}

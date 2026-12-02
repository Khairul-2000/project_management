import { isFuzzyTokenMatch, normalizePersonName } from "./nameMatch.js";
import { listClientProjects } from "./clientProjectsStore.js";
import { listMaintenance } from "./maintenanceStore.js";

/**
 * Parse the "Maintenance Project" tab. It is organised by member:
 *   | Employee Id | Member Name | Maintenance project | Running Project |
 *   | 19462       | Ovie ...    | "1.Ni_colie,\n 2.Kieran" | ... |
 * Rows without a member list maintenance projects nobody is assigned to yet.
 * Only the maintenance column is read; running work comes from the month tabs.
 */

const compact = (v) => String(v || "").toLowerCase().replace(/[^a-z0-9]/g, "");

function findHeader(values) {
  for (let i = 0; i < Math.min(values.length, 10); i++) {
    const row = (values[i] || []).map((c) => String(c || "").trim().toLowerCase());
    const maint = row.findIndex((c) => c.includes("maintenance") || c.includes("maintainance"));
    if (maint === -1) continue;
    let member = row.findIndex((c) => c.includes("member name"));
    if (member === -1) member = row.findIndex((c) => c === "name" || c.includes("member"));
    return { headerAt: i, maint, member };
  }
  return null;
}

/** "1.Ni_colie,\n 2.Kieran" -> ["Ni_colie", "Kieran"] */
function splitItems(cell) {
  return String(cell || "")
    .split(/\r?\n|,(?=\s*\d+\s*\.)/)
    .map((x) => x.replace(/^\s*\d+\s*[.)]\s*/, "").replace(/[,;]+\s*$/, "").trim())
    .filter(Boolean);
}

/** "alex_hawlkin, (500 usd remaining)" -> { name: "alex_hawlkin", notes: ["500 usd remaining"], remaining: 500 } */
function parseItem(text) {
  const notes = [...String(text).matchAll(/\(([^)]*)\)/g)].map((m) => m[1].trim()).filter(Boolean);
  const name = String(text).replace(/\([^)]*\)/g, "").replace(/[,;]+/g, " ").replace(/\s+/g, " ").trim();
  let remaining = null;
  for (const n of notes) {
    const m = n.match(/([\d][\d,.]*)\s*k?\s*(usd|\$)?\s*remaining/i);
    if (m) {
      remaining = Number(m[1].replace(/,/g, ""));
      break;
    }
  }
  return { name, notes, remaining };
}

/** Suggest a client project: exact (letters/digits only), else a unique prefix match. */
function matchClientProject(name, cps) {
  const k = compact(name);
  if (!k) return null;
  const exact = cps.find((cp) => compact(cp.projectName) === k);
  if (exact) return exact;
  if (k.length < 4) return null;
  const prefix = cps.filter((cp) => {
    const c = compact(cp.projectName);
    return c.length >= 4 && (c.startsWith(k) || k.startsWith(c));
  });
  return prefix.length === 1 ? prefix[0] : null;
}

/**
 * Match a sheet member name to a user by how much of the USER's name it covers:
 * exact token = 1, close spelling = 0.8, averaged over the user's name tokens.
 * "Kahirul Islam" -> Khairul Islam (0.9), "Arif Mahmud Sisir" -> Sishir (0.8), not Galib Mahmud (0.5).
 */
function matchUser(sheetName, users) {
  const q = normalizePersonName(sheetName).split(/[^a-z0-9]+/).filter((t) => t.length >= 3);
  let best = null;
  for (const u of users) {
    const ut = normalizePersonName(u.name).split(/[^a-z0-9]+/).filter((t) => t.length >= 3);
    if (!ut.length) continue;
    let score = 0;
    for (const t of ut) {
      if (q.includes(t)) score += 1;
      else if (q.some((x) => isFuzzyTokenMatch(x, t) || isFuzzyTokenMatch(t, x))) score += 0.8;
    }
    score /= ut.length;
    if (!best || score > best.score) best = { user: u, score };
  }
  if (!best || best.score < 0.75) return null;
  return { user: best.user, exact: best.score === 1 };
}

export function buildImportPreview(values, users) {
  const header = findHeader(values || []);
  if (!header) {
    throw new Error('Could not find a "Maintenance project" column in the first 10 rows of the tab.');
  }
  // Disabled accounts are still team members (many work without an enabled login)
  const allUsers = users || [];
  const cps = listClientProjects();
  const existing = listMaintenance();

  const groups = new Map();
  const sheetMembers = new Map();
  for (const row of values.slice(header.headerAt + 1)) {
    const member = header.member >= 0 ? String(row[header.member] || "").replace(/\s+/g, " ").trim() : "";
    for (const item of splitItems(row[header.maint])) {
      const parsed = parseItem(item);
      if (!parsed.name) continue;
      const cp = matchClientProject(parsed.name, cps);
      const key = cp ? `cp:${cp.id}` : `name:${compact(parsed.name)}`;
      const g =
        groups.get(key) ||
        {
          key,
          projectName: cp ? cp.projectName : parsed.name,
          sheetNames: [],
          sheetMembers: [],
          clientProjectId: cp ? cp.id : "",
          remaining: null,
          notes: [],
        };
      if (!g.sheetNames.includes(parsed.name)) g.sheetNames.push(parsed.name);
      if (member && !g.sheetMembers.includes(member)) g.sheetMembers.push(member);
      for (const n of parsed.notes) if (!g.notes.includes(n)) g.notes.push(n);
      if (parsed.remaining != null) g.remaining = parsed.remaining;
      groups.set(key, g);
      if (member && !sheetMembers.has(member)) {
        const hit = matchUser(member, allUsers);
        sheetMembers.set(
          member,
          hit ? { userId: hit.user.id, userName: hit.user.name, exact: hit.exact } : { userId: "", userName: "", exact: false }
        );
      }
    }
  }

  const projects = [...groups.values()].map((g) => {
    const already = existing.find(
      (r) => (g.clientProjectId && r.clientProjectId === g.clientProjectId) || compact(r.projectName) === compact(g.projectName)
    );
    return { ...g, note: g.notes.join("; "), existingId: already?.id || "" };
  });

  return {
    members: [...sheetMembers.entries()].map(([sheetName, m]) => ({ sheetName, ...m })),
    projects,
    users: allUsers
      .map((u) => ({ id: u.id, name: u.name, active: u.active !== false }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    clientProjects: cps
      .map((cp) => ({ id: cp.id, projectName: cp.projectName }))
      .sort((a, b) => a.projectName.localeCompare(b.projectName)),
  };
}

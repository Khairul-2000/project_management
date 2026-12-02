import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { getRequestUser } from "./authApiMiddleware.js";
import { pathnameOf, readJsonBody, sendJson } from "./httpHelpers.js";
import { isAdminRole, isSuperAdmin } from "./roles.js";
import { listUsers, syncAssignmentsFromProjects } from "./usersStore.js";
import { projectNameKey } from "./clientProjectsStore.js";
import {
  deleteMaintenance,
  findMaintenance,
  linkMembersToUsers,
  listMaintenance,
  migratePhaseMaintenance,
  updateMaintenance,
  upsertMaintenance,
} from "./maintenanceStore.js";
import { buildImportPreview } from "./maintenanceImport.js";
import { readTabByTitle } from "./googleSheets.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PHASES_PATH = path.resolve(__dirname, "..", "public/data/projects.json");

function readPhases() {
  try {
    const parsed = JSON.parse(fs.readFileSync(PHASES_PATH, "utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** Members' assignments include projects they maintain; refresh after member changes. */
function refreshAssignments() {
  try {
    syncAssignmentsFromProjects(readPhases());
  } catch (err) {
    console.error("[maintenance-api] assignment sync failed:", err.message);
  }
}

/** Project keys of the phases assigned to a member. */
function memberProjectKeys(user, phases) {
  const ids = new Set((user.assignedProjectIds || []).map(String));
  return new Set(phases.filter((p) => ids.has(String(p.id))).map((p) => projectNameKey(p.projectName)));
}

const isMemberOf = (record, user) => (record.members || []).some((m) => m.userId === user.id);

function visibleTo(user, records, phases) {
  if (isAdminRole(user)) return records;
  const keys = memberProjectKeys(user, phases);
  return records.filter((r) => isMemberOf(r, user) || keys.has(r.projectKey));
}

export function maintenanceApiMiddleware(req, res, next) {
  const pathname = pathnameOf(req);
  if (pathname !== "/api/maintenance" && !pathname.startsWith("/api/maintenance/")) {
    if (typeof next === "function") return next();
    return false;
  }
  return handle(req, res, pathname)
    .catch((err) => {
      console.error("[maintenance-api]", err);
      if (!res.headersSent) sendJson(res, 500, { error: err.message || "Maintenance API error" });
    })
    .then(() => true);
}

export async function handleMaintenanceApi(req, res) {
  const pathname = pathnameOf(req);
  if (pathname !== "/api/maintenance" && !pathname.startsWith("/api/maintenance/")) return false;
  await maintenanceApiMiddleware(req, res, () => {});
  return true;
}

async function handle(req, res, pathname) {
  const user = getRequestUser(req);
  if (!user) {
    sendJson(res, 401, { error: "Unauthorized" });
    return;
  }

  // ---- Import from the "Maintenance Project" tab (super admin) ----
  if (pathname === "/api/maintenance/import/preview" && req.method === "GET") {
    if (!isSuperAdmin(user)) return sendJson(res, 403, { error: "Only the super admin can import maintenance" });
    let tab;
    try {
      tab = await readTabByTitle(/mainten|maintain/i);
    } catch (err) {
      return sendJson(res, 400, { error: err.message || "Could not read the spreadsheet" });
    }
    if (!tab) {
      return sendJson(res, 404, { error: 'No tab named like "Maintenance Project" in the connected spreadsheet.' });
    }
    try {
      const preview = buildImportPreview(tab.values, listUsers());
      return sendJson(res, 200, { tab: tab.title, ...preview });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  if (pathname === "/api/maintenance/import" && req.method === "POST") {
    if (!isSuperAdmin(user)) return sendJson(res, 403, { error: "Only the super admin can import maintenance" });
    const body = await readJsonBody(req);
    const memberMap = body?.members || {}; // sheet name -> userId ("" = keep as a name only, "-" = skip)
    const usersById = new Map(listUsers().map((u) => [u.id, u]));
    let created = 0;
    let updated = 0;
    for (const p of Array.isArray(body?.projects) ? body.projects : []) {
      if (!p?.include || !String(p.projectName || "").trim()) continue;
      const members = [];
      for (const sheetName of p.sheetMembers || []) {
        const mapped = memberMap[sheetName];
        if (mapped === "-") continue;
        const u = mapped ? usersById.get(mapped) : null;
        members.push(u ? { userId: u.id, name: u.name } : { userId: "", name: sheetName });
      }
      const { created: isNew } = upsertMaintenance({
        projectName: p.projectName,
        clientProjectId: p.clientProjectId || "",
        members,
        remaining: p.remaining,
        note: p.note || "",
        source: "sheet",
      });
      if (isNew) created += 1;
      else updated += 1;
    }
    refreshAssignments();
    return sendJson(res, 200, { ok: true, created, updated, maintenance: listMaintenance() });
  }

  // ---- List ----
  if (pathname === "/api/maintenance" && req.method === "GET") {
    const phases = readPhases();
    const migrated = migratePhaseMaintenance(phases);
    // Name-only members (no account matched at import) link to the account with the same name
    const linked = linkMembersToUsers(listUsers());
    if (migrated || linked) refreshAssignments();
    return sendJson(res, 200, { maintenance: visibleTo(user, listMaintenance(), phases) });
  }

  // ---- Create (super admin: any project / member: a project they work on, joins it) ----
  if (pathname === "/api/maintenance" && req.method === "POST") {
    const body = await readJsonBody(req);
    const projectName = String(body?.projectName || "").trim();
    if (!projectName) return sendJson(res, 400, { error: "Choose a project" });

    if (isSuperAdmin(user)) {
      const usersById = new Map(listUsers().map((u) => [u.id, u]));
      const members = (body.memberIds || [])
        .map((id) => usersById.get(id))
        .filter(Boolean)
        .map((u) => ({ userId: u.id, name: u.name }));
      const result = upsertMaintenance({
        projectName,
        clientProjectId: body.clientProjectId || "",
        members,
        note: body.note,
        remaining: body.remaining,
        startedAt: body.startedAt,
      });
      refreshAssignments();
      return sendJson(res, 200, { ok: true, ...result });
    }
    if (isAdminRole(user)) return sendJson(res, 403, { error: "Only the super admin can change maintenance" });

    // Member: only projects they have phases on
    const keys = memberProjectKeys(user, readPhases());
    if (!keys.has(projectNameKey(projectName))) {
      return sendJson(res, 403, { error: "You can only start maintenance on a project you worked on" });
    }
    const result = upsertMaintenance({
      projectName,
      clientProjectId: body.clientProjectId || "",
      members: [{ userId: user.id, name: user.name || user.username }],
      note: body.note,
    });
    refreshAssignments();
    return sendJson(res, 200, { ok: true, ...result });
  }

  // ---- Update / delete one record ----
  const m = pathname.match(/^\/api\/maintenance\/([^/]+)$/);
  if (m) {
    const id = decodeURIComponent(m[1]);
    const record = findMaintenance(id);
    if (!record) return sendJson(res, 404, { error: "Maintenance project not found" });

    if (req.method === "DELETE") {
      if (!isSuperAdmin(user)) return sendJson(res, 403, { error: "Only the super admin can delete maintenance" });
      deleteMaintenance(id);
      refreshAssignments();
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === "PATCH") {
      const body = (await readJsonBody(req)) || {};
      let patch = {};
      if (isSuperAdmin(user)) {
        const allowed = ["projectName", "clientProjectId", "members", "note", "remaining", "startedAt", "status"];
        for (const k of allowed) if (body[k] !== undefined) patch[k] = body[k];
        if (body.memberIds !== undefined) {
          const usersById = new Map(listUsers().map((u) => [u.id, u]));
          const keepNameOnly = (record.members || []).filter((x) => !x.userId);
          patch.members = [
            ...(body.memberIds || []).map((uid) => usersById.get(uid)).filter(Boolean).map((u) => ({ userId: u.id, name: u.name })),
            ...(body.keepNameOnly === false ? [] : keepNameOnly.filter((x) => !(body.removeNames || []).includes(x.name))),
          ];
        }
      } else if (isAdminRole(user)) {
        return sendJson(res, 403, { error: "Only the super admin can change maintenance" });
      } else {
        // Member: join / leave themselves, edit the note on a project they maintain
        const keys = memberProjectKeys(user, readPhases());
        const member = isMemberOf(record, user);
        if (body.join) {
          if (!member && !keys.has(record.projectKey)) {
            return sendJson(res, 403, { error: "You can only join maintenance on a project you worked on" });
          }
          patch.members = [...(record.members || []), { userId: user.id, name: user.name || user.username }];
        } else if (body.leave) {
          patch.members = (record.members || []).filter((x) => x.userId !== user.id);
        } else if (body.note !== undefined) {
          if (!member) return sendJson(res, 403, { error: "Join this maintenance project to edit its note" });
          patch.note = body.note;
        } else {
          return sendJson(res, 403, { error: "Members can only join, leave or edit the note" });
        }
      }
      try {
        const updated = updateMaintenance(id, patch);
        if (patch.members !== undefined || patch.status !== undefined || patch.clientProjectId !== undefined || patch.projectName !== undefined) {
          refreshAssignments();
        }
        return sendJson(res, 200, { ok: true, record: updated });
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }
  }

  sendJson(res, 405, { error: "Method Not Allowed" });
}

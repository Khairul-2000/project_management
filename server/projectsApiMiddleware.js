import fs from "fs";
import crypto from "crypto";
import path from "path";
import { fileURLToPath } from "url";
import { getRequestUser } from "./authApiMiddleware.js";
import { pathnameOf, readJsonBody, sendJson } from "./httpHelpers.js";
import { syncAssignmentsFromProjects } from "./usersStore.js";
import { interconnectClientAndPhases } from "./clientProjectsStore.js";
import { isAdminRole, isSuperAdmin } from "./roles.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const DB_PATH = path.resolve(ROOT, "public/data/projects.json");
const DIST_DB_PATH = path.resolve(ROOT, "dist/data/projects.json");

function readProjects() {
  const raw = fs.readFileSync(DB_PATH, "utf8");
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed)) throw new Error("Database must be a JSON array");
  return parsed;
}

/** Revision of the stored projects (changes whenever sync or an edit rewrites the file). */
function currentRev() {
  try {
    return crypto.createHash("sha1").update(fs.readFileSync(DB_PATH)).digest("hex").slice(0, 16);
  } catch {
    return "0";
  }
}

function writeFileAtomic(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, content, "utf8");
  fs.renameSync(tmp, filePath);
}

function writeProjects(projects) {
  // Keep client-projects.json in sync; push role-matched teams onto phases
  const { phases: linked } = interconnectClientAndPhases(projects, { writePhases: false });
  const pretty = JSON.stringify(linked, null, 2) + "\n";
  writeFileAtomic(DB_PATH, pretty);
  try {
    writeFileAtomic(DIST_DB_PATH, pretty);
  } catch {
    /* dist may be missing */
  }
  try {
    syncAssignmentsFromProjects(linked);
  } catch (err) {
    console.error("[projects-api] assignment sync failed:", err.message);
  }
}

// Phase type + issue fields change only through PATCH /api/projects/:id/classification
const CLASSIFICATION_KEYS = ["phaseType", "maintenance", "issue"];

function keepClassification(next, prev) {
  const out = { ...next };
  for (const key of CLASSIFICATION_KEYS) {
    if (prev && prev[key] !== undefined) out[key] = prev[key];
    else delete out[key];
  }
  return out;
}

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Change a phase's type (running / maintenance) and/or its issue flag.
 *  - phaseType, maintenanceNote: the assigned member, or super admin
 *  - issue: super admin only
 */
async function handleClassification(req, res, user, phaseId) {
  let body;
  try {
    body = await readJsonBody(req);
  } catch {
    sendJson(res, 400, { error: "Invalid JSON" });
    return;
  }
  const projects = readProjects();
  const index = projects.findIndex((p) => String(p.id) === String(phaseId));
  if (index === -1) {
    sendJson(res, 404, { error: "Phase not found" });
    return;
  }
  const prev = projects[index];
  const next = { ...prev };
  const superAdmin = isSuperAdmin(user);
  const assigned = (user.assignedProjectIds || []).map(String).includes(String(prev.id));

  const touchesType = body.phaseType !== undefined || body.maintenanceNote !== undefined;
  if (touchesType) {
    if (!superAdmin && (isAdminRole(user) || !assigned)) {
      sendJson(res, 403, {
        error: isAdminRole(user)
          ? "Only the super admin can change a phase's type"
          : "You can only change the type of phases assigned to you",
      });
      return;
    }
    const type = body.phaseType !== undefined ? body.phaseType : prev.phaseType || "running";
    if (type !== "running" && type !== "maintenance") {
      sendJson(res, 400, { error: 'phaseType must be "running" or "maintenance"' });
      return;
    }
    if (type === "maintenance") {
      const was = prev.phaseType === "maintenance" ? prev.maintenance || {} : {};
      next.phaseType = "maintenance";
      next.maintenance = {
        startedAt: was.startedAt || todayIso(),
        note: String(body.maintenanceNote !== undefined ? body.maintenanceNote : was.note || "").trim().slice(0, 500),
        setBy: was.setBy || user.id,
        setByName: was.setByName || user.name || user.username || "",
        updatedAt: new Date().toISOString(),
      };
    } else {
      next.phaseType = "running";
      delete next.maintenance;
    }
  }

  if (body.issue !== undefined) {
    if (!superAdmin) {
      sendJson(res, 403, { error: "Only the super admin can flag or resolve issues" });
      return;
    }
    if (body.issue === null) {
      delete next.issue;
    } else {
      const reason = String(body.issue?.reason || "").trim().slice(0, 500);
      if (!reason) {
        sendJson(res, 400, { error: "Give a reason for the issue" });
        return;
      }
      next.issue = {
        reason,
        flaggedBy: prev.issue?.flaggedBy || user.id,
        flaggedByName: prev.issue?.flaggedByName || user.name || user.username || "",
        flaggedAt: prev.issue?.flaggedAt || new Date().toISOString(),
      };
    }
  }

  if (!touchesType && body.issue === undefined) {
    sendJson(res, 400, { error: "Nothing to change" });
    return;
  }

  projects[index] = next;
  writeProjects(projects);
  res.setHeader("X-Projects-Rev", currentRev());
  sendJson(res, 200, { ok: true, project: next, rev: currentRev() });
}

function filterForUser(projects, user) {
  if (!user) return [];
  if (isAdminRole(user)) return projects;
  const allowed = new Set((user.assignedProjectIds || []).map(String));
  return projects.filter((p) => allowed.has(String(p.id)));
}

function assertWriteAllowed(user, nextProjects, prevProjects) {
  const prevById = new Map(prevProjects.map((p) => [String(p.id), p]));
  const nextById = new Map(nextProjects.map((p) => [String(p.id), p]));

  // Project deletion is strictly restricted to Super Admin
  for (const id of prevById.keys()) {
    if (!nextById.has(id)) {
      if (!isSuperAdmin(user)) {
        throw new Error("Only super admin can delete projects or phases");
      }
    }
  }

  if (isAdminRole(user)) return;

  const allowed = new Set((user.assignedProjectIds || []).map(String));

  // Members cannot add projects
  if (nextProjects.length > prevProjects.length) {
    throw new Error("Members cannot add projects");
  }

  for (const [id, next] of nextById) {
    if (!allowed.has(id)) {
      const prev = prevById.get(id);
      if (JSON.stringify(prev) !== JSON.stringify(next)) {
        throw new Error("Members can only edit assigned projects");
      }
    } else {
      const prev = prevById.get(id);
      if (prev) {
        if (String(prev.price) !== String(next.price)) {
          throw new Error("Members cannot edit project prices");
        }
        if (
          (next.githubUrl !== undefined && next.githubUrl !== (prev.githubUrl || "")) ||
          (next.gitlabUrl !== undefined && next.gitlabUrl !== (prev.gitlabUrl || ""))
        ) {
          throw new Error("Members cannot edit repository links");
        }
      }
    }
  }
}

/**
 * Authenticated projects API with member ACL.
 */
export function projectsApiMiddleware(req, res, next) {
  const pathname = pathnameOf(req);
  if (pathname !== "/api/projects" && !pathname.startsWith("/api/projects/")) {
    if (typeof next === "function") return next();
    return false;
  }

  const handled = handle(req, res).catch((err) => {
    console.error("[projects-api]", err);
    if (!res.headersSent) sendJson(res, 500, { error: err.message || "Projects API error" });
  });
  return handled.then(() => true);
}

export async function handleProjectsApi(req, res) {
  const pathname = pathnameOf(req);
  if (pathname !== "/api/projects" && !pathname.startsWith("/api/projects/")) {
    return false;
  }
  await projectsApiMiddleware(req, res, () => {});
  return true;
}

async function handle(req, res) {
  const user = getRequestUser(req);
  if (!user) {
    sendJson(res, 401, { error: "Unauthorized" });
    return;
  }

  const classMatch = pathnameOf(req).match(/^\/api\/projects\/([^/]+)\/classification$/);
  if (classMatch) {
    if (req.method !== "PATCH") {
      sendJson(res, 405, { error: "Method Not Allowed" });
      return;
    }
    await handleClassification(req, res, user, decodeURIComponent(classMatch[1]));
    return;
  }

  if (req.method === "GET") {
    const projects = filterForUser(readProjects(), user);
    res.setHeader("X-Projects-Rev", currentRev());
    sendJson(res, 200, projects);
    return;
  }

  if (req.method === "PUT" || req.method === "POST") {
    const body = await readJsonBody(req);
    if (!Array.isArray(body)) {
      sendJson(res, 400, { error: "Database must be a JSON array" });
      return;
    }
    // Optimistic concurrency: refuse writes based on a copy older than what sync wrote
    const ifMatch = String(req.headers["if-match"] || "").trim();
    if (ifMatch && ifMatch !== currentRev()) {
      res.setHeader("X-Projects-Rev", currentRev());
      sendJson(res, 409, { error: "Projects changed on the server", code: "STALE", rev: currentRev() });
      return;
    }
    const prev = readProjects();
    try {
      assertWriteAllowed(user, body, prev);
    } catch (err) {
      sendJson(res, 403, { error: err.message });
      return;
    }

    const prevByIdForClass = new Map(prev.map((p) => [String(p.id), p]));
    if (isSuperAdmin(user)) {
      writeProjects(body);
    } else if (isAdminRole(user)) {
      // Admins can't change phase type / issue through a bulk save
      writeProjects(body.map((p) => keepClassification(p, prevByIdForClass.get(String(p.id)))));
    } else {
      // Merge member edits into full DB for assigned ids only (preserve price and repo links)
      const allowed = new Set((user.assignedProjectIds || []).map(String));
      const nextById = new Map(body.map((p) => [String(p.id), p]));
      const merged = prev.map((p) => {
        const id = String(p.id);
        if (allowed.has(id) && nextById.has(id)) {
          const next = nextById.get(id);
          return {
            ...keepClassification(next, p),
            price: p.price,
            githubUrl: p.githubUrl,
            gitlabUrl: p.gitlabUrl,
          };
        }
        return p;
      });
      writeProjects(merged);
    }
    res.setHeader("X-Projects-Rev", currentRev());
    sendJson(res, 200, { ok: true, rev: currentRev() });
    return;
  }

  sendJson(res, 405, { error: "Method Not Allowed" });
}

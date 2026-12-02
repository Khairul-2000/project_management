import { getRequestUser } from "./authApiMiddleware.js";
import { pathnameOf, readJsonBody, sendJson } from "./httpHelpers.js";
import { isAdminRole, isSuperAdmin } from "./roles.js";
import { createIssue, deleteIssue, listIssues, updateIssue } from "./issuesStore.js";

/**
 * Standalone issues (project typed by the super admin, not a dashboard phase).
 * GET: admins. POST / PATCH / DELETE: super admin.
 */
export function issuesApiMiddleware(req, res, next) {
  const pathname = pathnameOf(req);
  if (pathname !== "/api/issues" && !pathname.startsWith("/api/issues/")) {
    if (typeof next === "function") return next();
    return false;
  }
  return handle(req, res, pathname)
    .catch((err) => {
      console.error("[issues-api]", err);
      if (!res.headersSent) sendJson(res, 500, { error: err.message || "Issues API error" });
    })
    .then(() => true);
}

export async function handleIssuesApi(req, res) {
  const pathname = pathnameOf(req);
  if (pathname !== "/api/issues" && !pathname.startsWith("/api/issues/")) return false;
  await issuesApiMiddleware(req, res, () => {});
  return true;
}

async function handle(req, res, pathname) {
  const user = getRequestUser(req);
  if (!user) return sendJson(res, 401, { error: "Unauthorized" });
  if (!isAdminRole(user)) return sendJson(res, 403, { error: "Only admins can see issues" });

  if (pathname === "/api/issues" && req.method === "GET") {
    return sendJson(res, 200, { issues: listIssues() });
  }

  if (!isSuperAdmin(user)) return sendJson(res, 403, { error: "Only the super admin can flag or resolve issues" });

  if (pathname === "/api/issues" && req.method === "POST") {
    try {
      return sendJson(res, 200, { ok: true, issue: createIssue((await readJsonBody(req)) || {}, user) });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  const m = pathname.match(/^\/api\/issues\/([^/]+)$/);
  if (m) {
    const id = decodeURIComponent(m[1]);
    if (req.method === "DELETE") {
      return deleteIssue(id) ? sendJson(res, 200, { ok: true }) : sendJson(res, 404, { error: "Issue not found" });
    }
    if (req.method === "PATCH") {
      try {
        const issue = updateIssue(id, (await readJsonBody(req)) || {});
        return issue ? sendJson(res, 200, { ok: true, issue }) : sendJson(res, 404, { error: "Issue not found" });
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }
  }

  sendJson(res, 405, { error: "Method Not Allowed" });
}

import {
  exchangeCode,
  formatHelpText,
  SHEET_FORMAT,
  getAuthUrl,
  getGoogleStatus,
  getPickerAccessToken,
  getPickerSettings,
  getSheetsConfig,
  inspectSpreadsheet,
  isGoogleConfigured,
  parseSpreadsheetId,
  saveSheetSettings,
  syncProjectsFromSheet,
} from "./googleSheets.js";
import { requireAdmin, requireSuperAdmin, requireUser } from "./authApiMiddleware.js";
import { pathnameOf, readBody, readJsonBody, sendJson } from "./httpHelpers.js";

function redirect(res, location) {
  res.statusCode = 302;
  res.setHeader("Location", location);
  res.end();
}

function queryOf(req) {
  const raw = req.url || "/";
  const q = raw.includes("?") ? raw.slice(raw.indexOf("?") + 1) : "";
  return new URLSearchParams(q);
}

export function resolveRedirectUri(req) {
  const configured = (process.env.GOOGLE_REDIRECT_URI || "").trim();
  if (!req) return configured || "http://localhost:8079/api/google/callback";

  const hostHeader = (req.headers["x-forwarded-host"] || req.headers.host || "").trim();
  const host = hostHeader.split(",")[0].trim();
  if (!host) return configured || "http://localhost:8079/api/google/callback";

  if (configured) {
    try {
      const u = new URL(configured);
      if (u.host === host) {
        return configured;
      }
    } catch {
      /* ignore invalid URL */
    }
  }

  const isLocal =
    host.startsWith("localhost") ||
    host.startsWith("127.0.0.1") ||
    host.startsWith("0.0.0.0");
  const protoHeader = req.headers["x-forwarded-proto"];
  const proto = protoHeader
    ? String(protoHeader).split(",")[0].trim()
    : req.socket?.encrypted
    ? "https"
    : isLocal
    ? "http"
    : "https";

  return `${proto}://${host}/api/google/callback`;
}

/**
 * Connect-style middleware for Google Sheets OAuth + sync.
 */
export function sheetsApiMiddleware(req, res, next) {
  const pathname = pathnameOf(req);

  if (!pathname.startsWith("/api/google") && !pathname.startsWith("/api/sheets/")) {
    if (typeof next === "function") return next();
    return false;
  }

  const handled = handle(req, res, pathname).catch((err) => {
    console.error("[sheets-api]", err);
    if (!res.headersSent) {
      sendJson(res, 500, { error: err.message || "Sheets API error" });
    }
  });

  return handled.then(() => true);
}

export async function handleSheetsApi(req, res) {
  const pathname = pathnameOf(req);
  if (!pathname.startsWith("/api/google") && !pathname.startsWith("/api/sheets/")) {
    return false;
  }
  await sheetsApiMiddleware(req, res, () => {});
  return true;
}

function friendlySheetError(err) {
  const msg = String(err?.message || "");
  if (msg.includes("invalid_grant")) return "Google authorization expired. Reconnect Google.";
  if (msg.includes("not connected")) return "Google is not connected yet. Connect Google first.";
  if (err?.code === "SCOPE_MISSING") return msg;
  if (/404|not found|403|permission|forbidden/i.test(msg)) {
    return "The dashboard has no access to that spreadsheet yet. Click “Choose spreadsheet” and pick it in the Google window.";
  }
  return msg || "Could not read the spreadsheet";
}

async function handle(req, res, pathname) {
  if (pathname === "/api/google/status" && req.method === "GET") {
    if (!requireUser(req, res)) return;
    sendJson(res, 200, getGoogleStatus());
    return;
  }

  if (pathname === "/api/google/auth" && req.method === "GET") {
    if (!requireSuperAdmin(req, res)) return;
    if (!isGoogleConfigured()) {
      sendJson(res, 400, {
        error: "Google OAuth is not configured. Copy .env.example to .env and add client credentials.",
      });
      return;
    }
    const redirectUri = resolveRedirectUri(req);
    redirect(res, getAuthUrl(redirectUri));
    return;
  }

  if (pathname === "/api/google/callback" && req.method === "GET") {
    const params = queryOf(req);
    const error = params.get("error");
    if (error) {
      redirect(res, `/?google=error&message=${encodeURIComponent(error)}`);
      return;
    }
    const code = params.get("code");
    if (!code) {
      redirect(res, "/?google=error&message=missing_code");
      return;
    }
    try {
      const redirectUri = resolveRedirectUri(req);
      await exchangeCode(code, redirectUri);
      redirect(res, "/?google=connected");
    } catch (err) {
      redirect(
        res,
        `/?google=error&message=${encodeURIComponent(err.message || "oauth_failed")}`
      );
    }
    return;
  }

  if (pathname === "/api/sheets/picker" && req.method === "GET") {
    if (!requireSuperAdmin(req, res)) return;
    const { apiKey, appId } = getPickerSettings();
    if (!apiKey || !appId) {
      sendJson(res, 400, {
        error: "Google Picker is not set up. Add GOOGLE_API_KEY to .env (see README).",
        code: "PICKER_NOT_CONFIGURED",
      });
      return;
    }
    try {
      const accessToken = await getPickerAccessToken();
      sendJson(res, 200, { apiKey, appId, accessToken });
    } catch (err) {
      sendJson(res, err.code === "SCOPE_MISSING" ? 409 : 400, {
        error: friendlySheetError(err),
        code: err.code || "PICKER_TOKEN",
      });
    }
    return;
  }

  if (pathname === "/api/sheets/config" && req.method === "GET") {
    if (!requireAdmin(req, res)) return;
    const cfg = getSheetsConfig();
    sendJson(res, 200, {
      spreadsheetId: cfg.sheetId,
      spreadsheetName: cfg.sheetName,
      selectedGids: cfg.selectedGids,
      excludedGids: cfg.excludedGids,
      autoIncludeMonthTabs: cfg.autoIncludeMonthTabs,
      status: getGoogleStatus(),
    });
    return;
  }

  if (pathname === "/api/sheets/tabs" && req.method === "GET") {
    if (!requireAdmin(req, res)) return;
    try {
      const id = parseSpreadsheetId(queryOf(req).get("id") || "");
      sendJson(res, 200, await inspectSpreadsheet(id || undefined));
    } catch (err) {
      sendJson(res, 400, { error: friendlySheetError(err) });
    }
    return;
  }

  if (pathname === "/api/sheets/config" && req.method === "PUT") {
    if (!requireSuperAdmin(req, res)) return;
    let body;
    try {
      body = await readJsonBody(req);
    } catch {
      sendJson(res, 400, { error: "Invalid JSON" });
      return;
    }
    const current = getSheetsConfig();
    const patch = {};
    let targetId = current.sheetId;

    if (body.spreadsheet !== undefined || body.spreadsheetId !== undefined) {
      const parsed = parseSpreadsheetId(body.spreadsheet ?? body.spreadsheetId);
      if (!parsed) {
        sendJson(res, 400, { error: "That is not a valid spreadsheet link or ID." });
        return;
      }
      targetId = parsed;
      if (parsed !== current.sheetId) {
        // Different workbook: old tab choices no longer apply
        patch.spreadsheetId = parsed;
        patch.selectedGids = [];
        patch.excludedGids = [];
        patch.knownGids = [];
      }
    }
    if (Array.isArray(body.selectedGids)) patch.selectedGids = body.selectedGids;
    if (Array.isArray(body.excludedGids)) patch.excludedGids = body.excludedGids;
    if (typeof body.autoIncludeMonthTabs === "boolean") {
      patch.autoIncludeMonthTabs = body.autoIncludeMonthTabs;
    }

    // Validate access + record the tabs the admin has now seen
    let info;
    try {
      info = await inspectSpreadsheet(targetId);
      patch.spreadsheetName = info.title;
      patch.knownGids = info.tabs.map((t) => t.gid);
    } catch (err) {
      sendJson(res, 400, { error: friendlySheetError(err) });
      return;
    }

    // Reject a spreadsheet with no tab in the expected format
    const checked = info.tabs.filter((t) => t.format);
    if (targetId !== current.sheetId && checked.length && !checked.some((t) => t.format.ok)) {
      sendJson(res, 400, {
        error: `“${info.title || "This spreadsheet"}” is not in the supported format: none of its tabs has a "Project Name" column in row 1. ${formatHelpText()}`,
        code: "SHEET_FORMAT",
        format: SHEET_FORMAT,
        tabs: info.tabs,
      });
      return;
    }

    // Reject explicitly ticked tabs that are in the wrong format
    if (Array.isArray(patch.selectedGids) && patch.selectedGids.length) {
      const chosen = new Set(patch.selectedGids.map(Number));
      const bad = info.tabs.filter((t) => chosen.has(t.gid) && t.format && !t.format.ok);
      if (bad.length) {
        sendJson(res, 400, {
          error: `These tabs are not in the supported format: ${bad
            .map((t) => `“${t.title}” (${t.format.reason})`)
            .join("; ")}. Untick them or fix the headers. ${formatHelpText()}`,
          code: "SHEET_FORMAT",
          format: SHEET_FORMAT,
          tabs: info.tabs,
        });
        return;
      }
    }

    saveSheetSettings(patch);
    sendJson(res, 200, { ok: true, tabs: (await inspectSpreadsheet(targetId)).tabs });
    return;
  }

  if (pathname === "/api/sheets/sync" && (req.method === "POST" || req.method === "GET")) {
    if (req.method === "POST") await readBody(req).catch(() => "");
    if (!requireAdmin(req, res)) return;
    if (!isGoogleConfigured()) {
      sendJson(res, 400, { error: "Google OAuth is not configured in .env" });
      return;
    }
    try {
      const result = await syncProjectsFromSheet();
      sendJson(res, 200, {
        ok: true,
        count: result.count,
        lastSyncAt: result.lastSyncAt,
        sheetTitle: result.sheetTitle,
        sheetTitles: result.sheetTitles,
        tabErrors: result.tabErrors,
        stats: result.stats,
        changed: result.changed,
        projects: result.projects,
      });
    } catch (err) {
      const msg = String(err.message || "");
      if (msg.includes("invalid_grant")) {
        sendJson(res, 401, {
          error: "Google authorization expired. Please click 'Reconnect Google' to re-authenticate.",
          code: "INVALID_GRANT",
        });
      } else {
        sendJson(res, 500, { error: msg || "Sheet sync failed" });
      }
    }
    return;
  }

  sendJson(res, 405, { error: "Method Not Allowed" });
}

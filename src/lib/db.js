import { normalizeProjects } from "./utils";
import {
  initClientStorage,
  getClientProjects,
  saveClientProjects,
  getStoredClientProjects,
  updateSingleClientProject,
} from "./clientStorage";

const opts = { credentials: "include", cache: "no-store" };

// Last server revision + the rows as the server last gave them (base for rebasing edits)
let lastRev = "";
let baseById = new Map();

function rememberBase(rows, rev) {
  if (rev) lastRev = rev;
  baseById = new Map(rows.map((p) => [String(p.id), JSON.stringify(p)]));
}

/**
 * 3-way merge after a stale write: keep rows the user edited, take everything else
 * from the server (so a background sync is never overwritten by an old browser copy).
 */
export function rebaseProjects(clientRows, serverRows, base = baseById) {
  const clientById = new Map(clientRows.map((p) => [String(p.id), p]));
  const serverIds = new Set(serverRows.map((p) => String(p.id)));
  const out = [];
  for (const s of serverRows) {
    const id = String(s.id);
    const c = clientById.get(id);
    if (!c) {
      if (!base.has(id)) out.push(s); // new on server (e.g. synced) -> keep
      continue; // user deleted it
    }
    out.push(JSON.stringify(c) !== base.get(id) ? c : s);
  }
  for (const c of clientRows) {
    const id = String(c.id);
    if (!serverIds.has(id) && JSON.stringify(c) !== base.get(id)) out.push(c); // user-added/edited
  }
  return out;
}

export async function loadProjectsFromDb() {
  try {
    const res = await fetch("/api/projects", opts);
    if (res.status === 401) {
      const err = new Error("Unauthorized");
      err.code = 401;
      throw err;
    }
    if (res.ok) {
      const data = await res.json();
      const normalized = normalizeProjects(data);
      rememberBase(normalized, res.headers.get("X-Projects-Rev"));
      // Keep client storage in sync for offline/client fallback
      saveClientProjects(normalized).catch(() => {});
      return { projects: normalized, canWrite: true };
    }
  } catch (err) {
    if (err.code === 401) throw err;
    console.warn("[db] /api/projects request failed, attempting client fallback:", err.message);
  }

  // Graceful client fallback
  try {
    const { projects } = await initClientStorage();
    return { projects: normalizeProjects(projects), canWrite: true };
  } catch (err) {
    console.error("Failed to load local database:", err);
    return { projects: [], canWrite: true };
  }
}

async function putProjects(rows) {
  return fetch("/api/projects", {
    ...opts,
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      ...(lastRev ? { "If-Match": lastRev } : {}),
    },
    body: JSON.stringify(rows, null, 2),
  });
}

/**
 * Change a phase's type (running / maintenance) or issue flag.
 * payload: { phaseType?, maintenanceNote?, issue?: { reason } | null }
 */
export async function updatePhaseClassification(phaseId, payload) {
  const res = await fetch(`/api/projects/${encodeURIComponent(phaseId)}/classification`, {
    ...opts,
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Could not update the phase");
  const [project] = normalizeProjects([data.project]);
  // Server now holds this row as-is; keep the rebase base and revision current
  baseById.set(String(project.id), JSON.stringify(project));
  if (data.rev) lastRev = data.rev;
  return project;
}

/** Returns { projects, rebased } — rebased=true when a newer server copy was merged in. */
export async function saveProjectsToDb(projects) {
  let normalized = normalizeProjects(projects);
  let rebased = false;
  // Always update client storage
  await saveClientProjects(normalized);

  try {
    let res = await putProjects(normalized);
    if (res.status === 409) {
      const latest = await fetch("/api/projects", opts);
      if (latest.ok) {
        const serverRows = normalizeProjects(await latest.json());
        normalized = rebaseProjects(normalized, serverRows);
        rebased = true;
        lastRev = latest.headers.get("X-Projects-Rev") || "";
        res = await putProjects(normalized);
      }
    }
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || "Failed to save database to server");
    }
    const data = await res.json().catch(() => ({}));
    rememberBase(normalized, data.rev || res.headers.get("X-Projects-Rev"));
    if (rebased) await saveClientProjects(normalized);
  } catch (err) {
    console.warn("[db] Server save failed, saved to client storage:", err.message);
  }
  return { projects: normalized, rebased };
}

export async function getGoogleStatus() {
  try {
    const res = await fetch("/api/google/status", opts);
    if (res.ok) {
      return await res.json();
    }
  } catch (err) {
    console.warn("[db] Could not fetch /api/google/status:", err.message);
  }

  return {
    configured: false,
    connected: false,
    email: null,
    lastSyncAt: null,
  };
}

export function getGoogleAuthUrl() {
  return "/api/google/auth";
}

export async function syncFromSheets() {
  const res = await fetch("/api/sheets/sync", {
    ...opts,
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  if (res.ok) {
    const data = await res.json();
    const normalized = normalizeProjects(data.projects || []);
    await saveClientProjects(normalized);
    return {
      ok: true,
      projects: normalized,
      lastSyncAt: data.lastSyncAt || new Date().toISOString(),
      count: data.count ?? normalized.length,
      sheetTitle: data.sheetTitle || "",
      sheetTitles: Array.isArray(data.sheetTitles) ? data.sheetTitles : [],
      tabErrors: Array.isArray(data.tabErrors) ? data.tabErrors : [],
      stats: data.stats || null,
    };
  }
  const data = await res.json().catch(() => ({}));
  throw new Error(data.error || "Google Sheets sync failed");
}

export async function loadClientProjects() {
  try {
    const res = await fetch("/api/client-projects", opts);
    if (res.status === 401) {
      const err = new Error("Unauthorized");
      err.code = 401;
      throw err;
    }
    if (res.ok) {
      const data = await res.json();
      const list = Array.isArray(data.clientProjects) ? data.clientProjects : [];
      return list;
    }
  } catch (err) {
    if (err.code === 401) throw err;
    console.warn("[db] /api/client-projects failed, using client storage:", err.message);
  }

  try {
    return await getStoredClientProjects();
  } catch (err) {
    console.error("Failed to load client projects:", err);
    return [];
  }
}

export async function patchClientProject(id, payload) {
  let updatedClientProject = null;
  let phasesUpdated = 0;

  try {
    const res = await fetch(`/api/client-projects/${encodeURIComponent(id)}`, {
      ...opts,
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      const data = await res.json();
      updatedClientProject = data.clientProject;
      phasesUpdated = data.phasesUpdated ?? 0;
    }
  } catch (err) {
    console.warn("[db] Failed to patch on server, patching client storage:", err.message);
  }

  // Also update client storage
  try {
    const localUpdated = await updateSingleClientProject(id, payload);
    return {
      clientProject: updatedClientProject || localUpdated,
      phasesUpdated,
    };
  } catch (err) {
    console.error("Failed to patch client project in storage:", err);
    if (updatedClientProject) {
      return { clientProject: updatedClientProject, phasesUpdated };
    }
    throw new Error(err.message || "Failed to update client project");
  }
}

// ---- Sheet settings (spreadsheet + tab selection) ----

async function jsonOrThrow(res, fallback) {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || fallback);
    if (data.code) err.code = data.code;
    if (data.format) err.format = data.format;
    throw err;
  }
  return data;
}

export async function getSheetConfig() {
  return jsonOrThrow(await fetch("/api/sheets/config", opts), "Could not load sheet settings");
}

export async function getSheetTabs(spreadsheet) {
  const q = spreadsheet ? `?id=${encodeURIComponent(spreadsheet)}` : "";
  return jsonOrThrow(await fetch(`/api/sheets/tabs${q}`, opts), "Could not read the spreadsheet");
}

export async function saveSheetConfig(payload) {
  return jsonOrThrow(
    await fetch("/api/sheets/config", {
      ...opts,
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
    "Could not save sheet settings"
  );
}

export async function getPickerConfig() {
  const res = await fetch("/api/sheets/picker", opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || "Google Picker is not available");
    err.code = data.code;
    throw err;
  }
  return data;
}

// ---------------------------------------------------------------------------
// Maintenance (per project)
// ---------------------------------------------------------------------------
const jsonHeaders = { "Content-Type": "application/json" };

export async function listMaintenance() {
  const data = await jsonOrThrow(await fetch("/api/maintenance", opts), "Could not load maintenance");
  return Array.isArray(data.maintenance) ? data.maintenance : [];
}

/** Super admin: { projectName, clientProjectId?, memberIds?, note?, remaining? }. Member: { projectName, note? } (joins). */
export async function createMaintenance(payload) {
  return jsonOrThrow(
    await fetch("/api/maintenance", { ...opts, method: "POST", headers: jsonHeaders, body: JSON.stringify(payload) }),
    "Could not save maintenance"
  );
}

export async function updateMaintenance(id, patch) {
  return jsonOrThrow(
    await fetch(`/api/maintenance/${encodeURIComponent(id)}`, {
      ...opts,
      method: "PATCH",
      headers: jsonHeaders,
      body: JSON.stringify(patch),
    }),
    "Could not update maintenance"
  );
}

export async function deleteMaintenance(id) {
  return jsonOrThrow(
    await fetch(`/api/maintenance/${encodeURIComponent(id)}`, { ...opts, method: "DELETE" }),
    "Could not delete maintenance"
  );
}

export async function getMaintenanceImportPreview() {
  return jsonOrThrow(await fetch("/api/maintenance/import/preview", opts), "Could not read the maintenance tab");
}

export async function importMaintenance(payload) {
  return jsonOrThrow(
    await fetch("/api/maintenance/import", { ...opts, method: "POST", headers: jsonHeaders, body: JSON.stringify(payload) }),
    "Import failed"
  );
}

// ---------------------------------------------------------------------------
// Standalone issues (typed project, not a dashboard phase)
// ---------------------------------------------------------------------------
export async function listStandaloneIssues() {
  const data = await jsonOrThrow(await fetch("/api/issues", opts), "Could not load issues");
  return Array.isArray(data.issues) ? data.issues : [];
}

export async function createStandaloneIssue(payload) {
  return jsonOrThrow(
    await fetch("/api/issues", { ...opts, method: "POST", headers: jsonHeaders, body: JSON.stringify(payload) }),
    "Could not save the issue"
  );
}

export async function updateStandaloneIssue(id, patch) {
  return jsonOrThrow(
    await fetch(`/api/issues/${encodeURIComponent(id)}`, { ...opts, method: "PATCH", headers: jsonHeaders, body: JSON.stringify(patch) }),
    "Could not update the issue"
  );
}

export async function deleteStandaloneIssue(id) {
  return jsonOrThrow(await fetch(`/api/issues/${encodeURIComponent(id)}`, { ...opts, method: "DELETE" }), "Could not resolve the issue");
}

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { google } from "googleapis";
import dotenv from "dotenv";
import { syncAssignmentsFromProjects } from "./usersStore.js";
import { readSheetConfig, writeSheetConfig } from "./sheetConfigStore.js";
import {
  clientProjectHasTeam,
  ensureClientProjectsFromPhases,
  getClientProjectMap,
  projectNameKey,
  applyClientTeamToSinglePhase,
} from "./clientProjectsStore.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

dotenv.config({ path: path.join(ROOT, ".env") });

const DB_PATH = path.resolve(ROOT, "public/data/projects.json");
const DIST_DB_PATH = path.resolve(ROOT, "dist/data/projects.json");
const TOKEN_PATH = path.resolve(ROOT, ".google-tokens.json");

const SCOPES = [
  // Per-file access only: the app can open just the spreadsheets the user picks in Google Picker.
  // (spreadsheets.readonly would show "See all your Google Sheets spreadsheets".)
  "https://www.googleapis.com/auth/drive.file",
  "https://www.googleapis.com/auth/userinfo.email",
];

// Accepted header names (lowercased, single-spaced) -> project field.
// Only columns that exist in a tab are applied; missing ones leave system data alone.
const HEADER_TO_FIELD = {
  "initial data": "date",
  date: "date",
  "sales person": "salesPerson",
  "profile name": "profile",
  "teams name": "teamName",
  "team name": "teamName",
  "project name": "projectName",
  "project price": "price",
  "delivery amount": "price",
  amount: "price",
  price: "price",
  "phase name": "phase",
  "order id": "orderId",
  dateline: "dateline",
  "sales status": "salesStatus",
  "team lead status": "teamLeadStatus",
  "extend count": "sheetExtendCount",
};

// What a tab's first row must look like to be synced. Shown to admins when a sheet doesn't match.
export const SHEET_FORMAT = {
  required: ["Project Name"],
  recommended: [
    "Order ID",
    "Phase Name",
    "Date",
    "Project Price",
    "Dateline",
    "Sales Person",
    "Profile Name",
    "Team Name",
    "Sales Status",
    "Team Lead Status",
    "Assign Member by Team / Project Contributor (people)",
  ],
  note: "Any other column (e.g. Progress, Feedback) is kept and shown on the phase page.",
};

const FIELD_LABEL = {
  date: "Date",
  salesPerson: "Sales Person",
  profile: "Profile Name",
  teamName: "Team Name",
  projectName: "Project Name",
  price: "Project Price",
  phase: "Phase Name",
  orderId: "Order ID",
  dateline: "Dateline",
  salesStatus: "Sales Status",
  teamLeadStatus: "Team Lead Status",
  sheetExtendCount: "Extend Count",
};

// The header row may sit below a title / blank rows; look this far down for it.
export const HEADER_SCAN_ROWS = 10;

/** Index of the first row (within HEADER_SCAN_ROWS) that has a "Project Name" column, or -1. */
export function findHeaderRow(rows) {
  const limit = Math.min((rows || []).length, HEADER_SCAN_ROWS);
  for (let i = 0; i < limit; i++) {
    if (buildHeaderIndex(rows[i]).projectName != null) return i;
  }
  return -1;
}

/** Check a tab's first rows (array of rows) against SHEET_FORMAT. */
export function checkTabFormat(rows) {
  const list = rows || [];
  const headerAt = findHeaderRow(list);
  if (headerAt >= 0) {
    const index = buildHeaderIndex(list[headerAt]);
    const matched = Object.keys(index).map((f) => FIELD_LABEL[f] || f);
    return { ok: true, reason: "", matched, missing: [], headerRow: headerAt + 1 };
  }
  // Explain what was found instead, using the first non-empty row
  const firstIdx = list.slice(0, HEADER_SCAN_ROWS).findIndex((r) => (r || []).some((c) => String(c || "").trim()));
  if (firstIdx === -1) {
    return {
      ok: false,
      reason: `The first ${HEADER_SCAN_ROWS} rows are empty (no column headers)`,
      matched: [],
      missing: [...SHEET_FORMAT.required],
    };
  }
  const found = list[firstIdx].map((c) => String(c || "").trim()).filter(Boolean).slice(0, 8);
  return {
    ok: false,
    reason: `No "Project Name" column in the first ${HEADER_SCAN_ROWS} rows. Row ${firstIdx + 1} has: ${found
      .map((h) => `"${h}"`)
      .join(", ")}${found.length === 8 ? ", …" : ""}`,
    matched: [],
    missing: [...SHEET_FORMAT.required],
  };
}

export function formatHelpText() {
  return (
    `Each synced tab needs a header row (within the first ${HEADER_SCAN_ROWS} rows) that includes "${SHEET_FORMAT.required.join('", "')}". ` +
    `Other supported columns: ${SHEET_FORMAT.recommended.join(", ")}.`
  );
}

const LOCAL_ONLY_KEYS = [
  "supervisor",
  "shift",
  "possibility",
  "teamMembers",
  "subtasks",
  "notes",
  "membersRaw",
  "extensions",
  "deliveryDate",
  "stackLocked",
  "githubUrl",
  "gitlabUrl",
  "phaseType",
  "maintenance",
  "issue",
];

function env(name, fallback = "") {
  return String(process.env[name] ?? fallback).trim();
}

export function getSheetsConfig() {
  const saved = readSheetConfig();
  return {
    clientId: env("GOOGLE_CLIENT_ID"),
    clientSecret: env("GOOGLE_CLIENT_SECRET"),
    redirectUri: env("GOOGLE_REDIRECT_URI", "http://localhost:8079/api/google/callback"),
    sheetId: saved.spreadsheetId,
    sheetName: saved.spreadsheetName,
    selectedGids: saved.selectedGids,
    excludedGids: saved.excludedGids,
    knownGids: saved.knownGids,
    autoIncludeMonthTabs: saved.autoIncludeMonthTabs,
    tabPrefix: saved.tabPrefix,
  };
}

export function isGoogleConfigured() {
  const { clientId, clientSecret } = getSheetsConfig();
  return Boolean(clientId && clientSecret);
}

function deriveStack(phase) {
  const p = (phase || "").toLowerCase();
  if (!p) return "Other";

  // Backend always wins — "Mobile App Backend" / "AI App Backend" → Backend
  if (p.includes("backend")) return "Backend";

  // App frontends (not website) → App Development, not generic Frontend
  const isWebsite = p.includes("website") || p.includes("web site");
  const isAppFrontend =
    !isWebsite &&
    p.includes("frontend") &&
    (/\bmobile\s+app\b/.test(p) ||
      /\bai\s+app\b/.test(p) ||
      /\bapp\s+frontend\b/.test(p) ||
      /\bapp\b/.test(p) ||
      /\bmobile\b/.test(p));
  if (isAppFrontend) return "App Development";

  if (p.includes("frontend")) return "Frontend";
  if (p.includes("ui/ux") || p.includes("ui ux") || (/\bui\b/.test(p) && /\bux\b/.test(p))) return "UI/UX";
  if (p.includes("automation")) return "Automation";
  if (p.includes("deploy") || p.includes("publish")) return "Deploy";
  return "Other";
}

function extractOrderId(urlOrId) {
  let value = String(urlOrId || "").trim();
  if (!value) return "";
  const match = value.match(/\/orders\/([^/?#]+)/i);
  if (match) value = match[1];
  // Sheets sometimes prefix Fiverr ids with "#"
  value = value.replace(/^#+/, "").trim();
  return value;
}

function stableHash(input) {
  let h = 0;
  const s = String(input);
  for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  return Math.abs(h).toString(36);
}

function defaultSubtasks() {
  return [
    { id: "1", text: "Requirements gathering & analysis", completed: false },
    { id: "2", text: "UI/UX Mockup design", completed: false },
    { id: "3", text: "Core API development", completed: false },
    { id: "4", text: "Frontend integration & testing", completed: false },
    { id: "5", text: "Client review & revisions", completed: false },
    { id: "6", text: "Final deployment & delivery", completed: false },
  ];
}

function readJsonFile(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

function writeFileAtomic(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, content, "utf8");
  fs.renameSync(tmp, filePath);
}

function writeProjectsJson(projects) {
  // Re-seed client teams from final phase teams + stamp clientProjectId
  ensureClientProjectsFromPhases(projects);
  const pretty = JSON.stringify(projects, null, 2) + "\n";
  writeFileAtomic(DB_PATH, pretty);
  try {
    writeFileAtomic(DIST_DB_PATH, pretty);
  } catch {
    /* dist may be missing */
  }
  try {
    syncAssignmentsFromProjects(projects);
  } catch (err) {
    console.error("[sheets] assignment sync failed:", err.message);
  }
}

export function loadTokens() {
  return readJsonFile(TOKEN_PATH, null);
}

export function saveTokens(tokens) {
  const prev = loadTokens() || {};
  const next = { ...prev, ...tokens };
  fs.writeFileSync(TOKEN_PATH, JSON.stringify(next, null, 2) + "\n", "utf8");
  return next;
}

export function createOAuthClient(redirectUriOverride) {
  const { clientId, clientSecret, redirectUri } = getSheetsConfig();
  if (!clientId || !clientSecret) {
    throw new Error("Missing GOOGLE_CLIENT_ID or GOOGLE_CLIENT_SECRET in .env");
  }
  return new google.auth.OAuth2(clientId, clientSecret, redirectUriOverride || redirectUri);
}

export function getAuthUrl(redirectUri) {
  const client = createOAuthClient(redirectUri);
  return client.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    scope: SCOPES,
  });
}

export function hasFileScope(scope) {
  return String(scope || "").includes("auth/drive.file");
}

/** Browser settings the Google Picker needs. Project number = leading digits of the OAuth client id. */
export function getPickerSettings() {
  const { clientId } = getSheetsConfig();
  const explicit = env("GOOGLE_PROJECT_NUMBER");
  return {
    apiKey: env("GOOGLE_API_KEY"),
    appId: explicit || (clientId.match(/^(\d+)-/)?.[1] ?? ""),
  };
}

/** Short-lived access token for the Picker (super admin only; drive.file scope). */
export async function getPickerAccessToken() {
  const stored = loadTokens();
  if (!stored?.refresh_token && !stored?.access_token) {
    throw new Error("Google not connected. Open Connect Google first.");
  }
  if (!hasFileScope(stored.scope)) {
    const err = new Error("Reconnect Google to switch to per-file access.");
    err.code = "SCOPE_MISSING";
    throw err;
  }
  const client = await getAuthedClient();
  const { token } = await client.getAccessToken();
  if (!token) throw new Error("Could not get a Google access token");
  return token;
}

export async function exchangeCode(code, redirectUri) {
  const client = createOAuthClient(redirectUri);
  const { tokens } = await client.getToken(code);
  client.setCredentials(tokens);

  // Google lets users untick permissions; without this one the app can open nothing.
  if (!hasFileScope(tokens.scope)) {
    throw new Error(
      "Permission missing: tick the box that lets the dashboard access files you choose, then connect again."
    );
  }

  let email = "";
  try {
    const oauth2 = google.oauth2({ version: "v2", auth: client });
    const me = await oauth2.userinfo.get();
    email = me.data.email || "";
  } catch {
    /* userinfo optional; spreadsheets.readonly may not include email scope */
  }

  return saveTokens({
    access_token: tokens.access_token,
    refresh_token: tokens.refresh_token || loadTokens()?.refresh_token,
    expiry_date: tokens.expiry_date,
    scope: tokens.scope,
    token_type: tokens.token_type,
    email,
  });
}

async function getAuthedClient() {
  const stored = loadTokens();
  if (!stored?.refresh_token && !stored?.access_token) {
    throw new Error("Google not connected. Open Connect Google first.");
  }
  const client = createOAuthClient();
  client.setCredentials(stored);
  client.on("tokens", (tokens) => {
    saveTokens({
      access_token: tokens.access_token ?? stored.access_token,
      refresh_token: tokens.refresh_token ?? stored.refresh_token,
      expiry_date: tokens.expiry_date ?? stored.expiry_date,
    });
  });
  return client;
}

const MONTH_INDEX = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

async function listSheetTabs(sheets, spreadsheetId) {
  const meta = await sheets.spreadsheets.get({
    spreadsheetId,
    fields: "sheets.properties(sheetId,title,index)",
  });
  return (meta.data.sheets || [])
    .map((s) => ({
      gid: Number(s.properties?.sheetId),
      title: String(s.properties?.title || "").trim(),
      index: Number(s.properties?.index ?? 0),
    }))
    .filter((s) => s.title);
}

function tabSortKey(title) {
  const m = String(title).match(/\b([A-Za-z]+)[\s\-_.]*(\d{4})\b/);
  if (!m) return 0;
  const month = MONTH_INDEX[m[1].toLowerCase()] || 0;
  const year = Number(m[2]) || 0;
  return year * 100 + month;
}

/** "Nov 2026", "STA Nov 2026", "STA DEC2026", "Dec-2026" — a plain month tab (not "WIP Nov 2026", "Member", ...). */
function isMonthTab(title) {
  const m = String(title).trim().match(/^(?:STA\s+)?([A-Za-z]+)[\s\-_.]*(\d{4})$/i);
  return Boolean(m && MONTH_INDEX[m[1].toLowerCase()]);
}

function selectTabsToSync(tabs, config) {
  const selected = new Set((config.selectedGids || []).map(Number));
  const excluded = new Set((config.excludedGids || []).map(Number));
  const prefix = String(config.tabPrefix || "").trim().toLowerCase();

  const chosen = tabs.filter((t) => {
    if (excluded.has(t.gid)) return false;
    if (selected.has(t.gid)) return true;
    if (config.autoIncludeMonthTabs && isMonthTab(t.title)) return true;
    if (prefix && t.title.toLowerCase().startsWith(prefix) && tabSortKey(t.title) > 0) return true;
    return false;
  });

  // Newest month first so duplicates keep the freshest row
  return chosen.sort((a, b) => tabSortKey(b.title) - tabSortKey(a.title) || a.index - b.index);
}

export function mapValuesToProjects(values, sheetTitle, sheetGid) {
  if (!values?.length) return [];
  const format = checkTabFormat(values);
  if (!format.ok) {
    throw new Error(`Tab "${sheetTitle}" is not in the expected format. ${format.reason}. ${formatHelpText()}`);
  }
  const headerAt = findHeaderRow(values);
  const headerIndex = buildHeaderIndex(values[headerAt]);

  const mapped = [];
  for (let r = headerAt + 1; r < values.length; r++) {
    const row = values[r] || [];
    if (!row.some((c) => String(c || "").trim())) continue;
    const item = mapSheetRow(row, headerIndex);
    if (item) {
      mapped.push({ ...item, sheetTab: sheetTitle, sheetGid });
    }
  }
  return mapped;
}

/** What one tab's row said about an order (an order can sit in several month tabs). */
function appearanceOf(row) {
  const a = { sheetTab: row.sheetTab, sheetGid: row.sheetGid };
  if (row.teamLeadStatus !== undefined) a.teamLeadStatus = row.teamLeadStatus;
  if (row.salesStatus !== undefined) a.salesStatus = row.salesStatus;
  if (row.price !== undefined) a.price = row.price;
  return a;
}

/**
 * One record per order. Rows arrive newest tab first, so the newest row wins;
 * every tab the order appears in is kept in `sheetAppearances` (newest first) so a
 * month view can show the order with that month's status and amount.
 */
export function dedupeMappedRows(rows) {
  const map = new Map();
  for (const row of rows) {
    const key = matchKey(row);
    const existing = map.get(key);
    if (!existing) {
      map.set(key, { ...row, sheetAppearances: [appearanceOf(row)] });
    } else if (!existing.sheetAppearances.some((a) => a.sheetGid === row.sheetGid)) {
      existing.sheetAppearances.push(appearanceOf(row));
    }
  }
  return [...map.values()];
}

function quoteSheetTitle(title) {
  return `'${String(title).replace(/'/g, "''")}'`;
}

/** "  Project\u00a0Name* " -> "project name": drops invisible chars, punctuation and extra spaces. */
function normalizeHeader(raw) {
  return String(raw || "")
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

// Columns that list people on the phase; their names feed membersRaw (used for assignments)
const MEMBER_HEADERS = new Set([
  "assign member by team",
  "assigned member",
  "assigned members",
  "assign member",
  "assign members",
  "members",
  "member",
  "team members",
  "team member",
  "project contributor",
  "project contributors",
  "contributor",
  "contributors",
  "developer",
  "developers",
]);

/**
 * Map a header row to field -> column index. Also records:
 *  _members: column indexes that list people
 *  _extra:   [{ i, label }] any other non-empty header, kept as-is on the phase (sheetFields)
 */
function buildHeaderIndex(headerRow) {
  const index = {};
  const members = [];
  const extra = [];
  (headerRow || []).forEach((raw, i) => {
    const key = normalizeHeader(raw);
    if (!key) return;
    const field = HEADER_TO_FIELD[key];
    if (field) {
      if (index[field] == null) index[field] = i;
    } else if (MEMBER_HEADERS.has(key)) {
      members.push(i);
    } else {
      extra.push({ i, label: String(raw).replace(/\s+/g, " ").trim() });
    }
  });
  Object.defineProperty(index, "_members", { value: members, enumerable: false });
  Object.defineProperty(index, "_extra", { value: extra, enumerable: false });
  return index;
}

function splitNames(value) {
  return String(value || "")
    .split(/[,;\n/&|]+/)
    .map((n) => n.trim())
    .filter(Boolean);
}

function cell(row, index, field) {
  const i = index[field];
  if (i == null) return "";
  return String(row[i] ?? "").trim();
}

function parsePrice(value) {
  const cleaned = String(value || "").replace(/[$,\s]/g, "");
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function matchKey(project) {
  const orderId = extractOrderId(project.orderId || project.orderUrl);
  if (orderId) return `order:${orderId.toLowerCase()}`;
  return `name:${String(project.projectName || "")
    .trim()
    .toLowerCase()}|${String(project.date || "").trim().toLowerCase()}`;
}

/** Prefer richer local fields when collapsing #FO… vs FO… duplicates. */
function preferPhase(a, b) {
  if (!a) return b;
  if (!b) return a;
  const aTeam = Array.isArray(a.teamMembers) ? a.teamMembers.length : 0;
  const bTeam = Array.isArray(b.teamMembers) ? b.teamMembers.length : 0;
  if (bTeam !== aTeam) return bTeam > aTeam ? b : a;
  const aNotes = String(a.notes || "").length;
  const bNotes = String(b.notes || "").length;
  if (bNotes !== aNotes) return bNotes > aNotes ? b : a;
  // Prefer id without "#" in sheet- prefix
  if (String(a.id).includes("#") && !String(b.id).includes("#")) return b;
  if (String(b.id).includes("#") && !String(a.id).includes("#")) return a;
  return a;
}

function dedupeExistingPhases(existing) {
  const byKey = new Map();
  for (const p of existing || []) {
    const key = matchKey(p);
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, p);
      continue;
    }
    const winner = preferPhase(prev, p);
    const loser = winner === prev ? p : prev;
    // Keep winner id stable without hash when possible
    const orderId = extractOrderId(winner.orderId || winner.orderUrl);
    const merged = {
      ...loser,
      ...winner,
      orderId: orderId || winner.orderId,
      id: orderId ? `sheet-${orderId}` : winner.id,
      teamMembers: preferPhase(
        { teamMembers: winner.teamMembers },
        { teamMembers: loser.teamMembers }
      ).teamMembers || winner.teamMembers || loser.teamMembers || [],
      supervisor: winner.supervisor || loser.supervisor || "",
      membersRaw: winner.membersRaw || loser.membersRaw || "",
      notes: winner.notes || loser.notes || "",
      subtasks: winner.subtasks?.length ? winner.subtasks : loser.subtasks,
      extensions: winner.extensions?.length ? winner.extensions : loser.extensions,
      deliveryDate: winner.deliveryDate || loser.deliveryDate || "",
    };
    byKey.set(key, merged);
  }
  return [...byKey.values()];
}

function mapSheetRow(row, index) {
  const orderRaw = cell(row, index, "orderId");
  const orderId = extractOrderId(orderRaw);
  const projectName = cell(row, index, "projectName");

  if (!projectName && !orderId) return null;
  // Header row repeated inside the data
  if (projectName.toLowerCase() === "project name") return null;

  const has = (field) => index[field] != null;
  const out = { projectName };

  // Only columns that exist in this tab are returned; absent ones keep system values.
  if (has("orderId")) {
    out.orderId = orderId;
    out.orderUrl = orderId
      ? orderRaw.includes("fiverr.com")
        ? orderRaw
        : `https://www.fiverr.com/orders/${orderId}/activities`
      : "";
  }
  if (has("date")) out.date = cell(row, index, "date");
  if (has("salesPerson")) out.salesPerson = cell(row, index, "salesPerson");
  if (has("profile")) out.profile = cell(row, index, "profile");
  if (has("teamName")) out.teamName = cell(row, index, "teamName");
  if (has("price")) out.price = parsePrice(cell(row, index, "price"));
  if (has("phase")) {
    out.phase = cell(row, index, "phase");
    out.stack = deriveStack(out.phase);
  }
  if (has("dateline")) out.dateline = cell(row, index, "dateline");
  if (has("salesStatus")) out.salesStatus = normalizeStatus(cell(row, index, "salesStatus"));
  if (has("teamLeadStatus")) out.teamLeadStatus = normalizeStatus(cell(row, index, "teamLeadStatus"));
  if (has("sheetExtendCount")) {
    const n = Number(cell(row, index, "sheetExtendCount"));
    if (Number.isFinite(n)) out.sheetExtendCount = n;
  }
  // People columns ("Assign Member by Team", "Project Contributor", ...) -> membersRaw
  if (index._members?.length) {
    const names = [];
    for (const i of index._members) {
      for (const n of splitNames(row[i])) {
        if (!names.some((x) => x.toLowerCase() === n.toLowerCase())) names.push(n);
      }
    }
    out.membersRaw = names.join(", ");
  }
  // Any other column (Progress, Feedback, ...) is kept as-is so sheet changes need no code change
  if (index._extra?.length) {
    const fields = {};
    for (const { i, label } of index._extra) fields[label] = String(row[i] ?? "").trim();
    out.sheetFields = fields;
  }
  return out;
}

function normalizeStatus(value) {
  const raw = String(value || "").trim();
  if (!raw) return "WIP";
  const lower = raw.toLowerCase();
  if (lower === "delivered") return "Delivered";
  if (lower === "wip") return "WIP";
  if (lower === "cancelled" || lower === "canceled") return "Cancelled";
  return raw;
}

function isSheetOwned(p) {
  return p?.source === "sheet" || (!p?.source && String(p?.id || "").startsWith("sheet-"));
}

function closedStatusOf(value) {
  const v = String(value || "").trim().toLowerCase();
  if (v === "delivered") return "Delivered";
  if (v === "cancelled" || v === "canceled") return "Cancelled";
  return "";
}

/**
 * Upsert sheet rows into the existing list. NOTHING is ever removed:
 *  - matched rows get only the sheet columns that exist in the tab
 *  - new rows are added with defaults
 *  - every other row (manual or no longer in the sheet) is kept untouched
 * Sheet rows that vanished from a successfully-read tab get `sheetMissing`.
 */
export function mergeProjects(sheetRows, existing, syncedGids, syncedTitles = []) {
  const existingDeduped = dedupeExistingPhases(existing).map((p) => ({
    ...p,
    source: p.source || (isSheetOwned(p) ? "sheet" : "manual"),
  }));
  const byKey = new Map();
  for (const p of existingDeduped) byKey.set(matchKey(p), p);

  ensureClientProjectsFromPhases([...existingDeduped, ...sheetRows]);
  const clientByKey = getClientProjectMap();

  const stats = { added: 0, updated: 0, unchanged: 0, missing: 0 };
  const touched = new Set();
  const nowIso = new Date().toISOString();

  const mergedSheetRows = sheetRows.map((mapped) => {
    const key = matchKey(mapped);
    const prev = byKey.get(key);
    if (prev) touched.add(prev);
    const nameKey = projectNameKey(mapped.projectName);
    const parent = clientByKey.get(nameKey);
    const orderId = extractOrderId(mapped.orderId || mapped.orderUrl || prev?.orderId);
    const id = prev?.id?.includes("#") && orderId
      ? `sheet-${orderId}`
      : prev?.id || (orderId ? `sheet-${orderId}` : `sheet-${stableHash(key)}`);

    let next;
    if (prev) {
      // Existing row: overlay only the sheet columns that came through
      next = { ...prev, ...mapped, id, source: prev.source || "sheet" };
      if (orderId) next.orderId = orderId;
      // Team Lead Status is system-owned unless the sheet has that column.
      // With only a Sales Status column, a *transition* to Delivered/Cancelled is applied once.
      // `sheetStatusSeen` remembers what the sheet last said, so a status you change in the
      // dashboard afterwards is never re-applied. Cancelled is also adopted on first sight.
      if (mapped.teamLeadStatus === undefined && mapped.salesStatus !== undefined) {
        const was = closedStatusOf(prev.salesStatus);
        const now = closedStatusOf(mapped.salesStatus);
        const seen = prev.sheetStatusSeen || "";
        if (now && now !== seen && (now !== was || now === "Cancelled")) {
          next.teamLeadStatus = now;
        }
        if (now) next.sheetStatusSeen = now;
        else delete next.sheetStatusSeen;
      }
    } else {
      const seeded = closedStatusOf(mapped.salesStatus);
      next = {
        date: "",
        salesPerson: "",
        profile: "",
        teamName: "",
        price: 0,
        phase: "",
        stack: "Other",
        orderUrl: "",
        dateline: "",
        salesStatus: "WIP",
        ...mapped,
        id,
        source: "sheet",
        orderId: orderId || mapped.orderId || "",
        teamLeadStatus: mapped.teamLeadStatus || seeded || "WIP",
        ...(mapped.teamLeadStatus === undefined && seeded ? { sheetStatusSeen: seeded } : {}),
        supervisor: "",
        shift: "Day",
        possibility: "No",
        teamMembers: [],
        subtasks: defaultSubtasks(),
        notes: "",
        membersRaw: "",
      };
    }

    delete next.sheetMissing;
    delete next.sheetMissingAt;
    // Dateline is a live countdown in the sheet; remember when it was read so the dashboard
    // can keep counting down (and ignore values from tabs that are no longer synced)
    if (mapped.dateline !== undefined) next.datelineSeenAt = nowIso;
    next.clientProjectId = parent?.id || prev?.clientProjectId || "";
    if (!next.teamMembers) next.teamMembers = [];
    if (!next.subtasks) next.subtasks = defaultSubtasks();

    // Keep admin-corrected department across sheet sync
    if (prev?.stackLocked && prev?.stack) {
      next.stack = prev.stack;
      next.stackLocked = true;
    }

    // Attach role-matched members from client project (keeps existing phase members)
    if (parent && clientProjectHasTeam(parent)) {
      const applied = applyClientTeamToSinglePhase(next, parent);
      delete applied._membersAdded;
      Object.assign(next, applied);
    }

    if (!prev) stats.added += 1;
    else if (JSON.stringify(prev) !== JSON.stringify(next)) stats.updated += 1;
    else stats.unchanged += 1;
    return next;
  });

  // Keep every row the sheet did not touch. Flag sheet rows that disappeared.
  const gids = new Set((syncedGids || []).map(Number));
  const titles = new Set((syncedTitles || []).map((t) => String(t).trim().toLowerCase()));
  // Older imports have no sheetGid; fall back to the tab name
  const fromSyncedTab = (p) =>
    p.sheetGid != null ? gids.has(Number(p.sheetGid)) : titles.has(String(p.sheetTab || "").trim().toLowerCase());
  const leftovers = existingDeduped
    .filter((p) => !touched.has(p))
    .map((p) => {
      if (isSheetOwned(p) && fromSyncedTab(p)) {
        stats.missing += 1;
        return p.sheetMissing ? p : { ...p, sheetMissing: true, sheetMissingAt: nowIso };
      }
      return p;
    });

  return { projects: [...mergedSheetRows, ...leftovers], stats };
}

export function getGoogleStatus() {
  const configured = isGoogleConfigured();
  const tokens = loadTokens();
  const connected = Boolean(configured && (tokens?.refresh_token || tokens?.access_token));
  const cfg = getSheetsConfig();
  return {
    configured,
    connected,
    email: tokens?.email || "",
    lastSyncAt: tokens?.lastSyncAt || null,
    lastError: syncState.lastError,
    autoSyncEnabled: Boolean(syncState.timer),
    // false = still on the old "all spreadsheets" permission (reconnect to narrow it)
    scopeOk: hasFileScope(tokens?.scope),
    pickerReady: Boolean(getPickerSettings().apiKey && getPickerSettings().appId),
    sheetId: cfg.sheetId,
    sheetName: cfg.sheetName,
    selectedGids: cfg.selectedGids,
    autoIncludeMonthTabs: cfg.autoIncludeMonthTabs,
    tabPrefix: cfg.tabPrefix,
  };
}

async function runSync() {
  const config = getSheetsConfig();
  const { sheetId } = config;
  if (!sheetId) throw new Error("No spreadsheet configured. Set GOOGLE_SHEET_ID or choose one in settings.");

  const auth = await getAuthedClient();
  const sheets = google.sheets({ version: "v4", auth });
  const tabs = await listSheetTabs(sheets, sheetId);
  const selected = selectTabsToSync(tabs, config);

  if (!selected.length) {
    const available = tabs.map((t) => t.title).join(", ") || "(none)";
    throw new Error(`No tabs selected for sync. Available tabs: ${available}`);
  }

  const allMapped = [];
  const syncedTitles = [];
  const syncedGids = [];
  const errors = [];
  let skipped = 0;

  for (const tab of selected) {
    try {
      const res = await sheets.spreadsheets.values.get({
        spreadsheetId: sheetId,
        range: `${quoteSheetTitle(tab.title)}!A:AZ`,
        majorDimension: "ROWS",
      });
      const values = res.data.values || [];
      const rows = mapValuesToProjects(values, tab.title, tab.gid);
      skipped += Math.max(0, values.length - 1 - rows.length);
      allMapped.push(...rows);
      syncedTitles.push(tab.title);
      syncedGids.push(tab.gid);
    } catch (err) {
      errors.push(`${tab.title}: ${err.message}`);
    }
  }

  if (!syncedTitles.length) {
    throw new Error(`Failed to read tabs. ${errors.join(" | ")}`);
  }

  const mapped = dedupeMappedRows(allMapped);
  const existing = readJsonFile(DB_PATH, []);
  const existingList = Array.isArray(existing) ? existing : [];
  const { projects: merged, stats } = mergeProjects(mapped, existingList, syncedGids, syncedTitles);

  const changed = JSON.stringify(merged) !== JSON.stringify(existingList);
  if (changed) writeProjectsJson(merged);

  const lastSyncAt = new Date().toISOString();
  saveTokens({ lastSyncAt });

  return {
    projects: merged,
    lastSyncAt,
    count: merged.length,
    sheetTitle: syncedTitles.join(", "),
    sheetTitles: syncedTitles,
    tabErrors: errors,
    stats: { ...stats, skipped },
    changed,
  };
}

// ---------------------------------------------------------------------------
// Single-flight sync: manual clicks, the browser and the timer share one run.
// ---------------------------------------------------------------------------
let inflight = null;
const syncState = { lastError: "", lastAutoAt: null, timer: null };

export function syncProjectsFromSheet() {
  if (inflight) return inflight;
  inflight = runSync()
    .then((result) => {
      syncState.lastError = "";
      return result;
    })
    .catch((err) => {
      syncState.lastError = err.message || "Sync failed";
      throw err;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

export function getSyncState() {
  return {
    syncing: Boolean(inflight),
    lastError: syncState.lastError,
    autoSyncEnabled: Boolean(syncState.timer),
    lastAutoAt: syncState.lastAutoAt,
  };
}

/** Background sync so data stays fresh even when nobody has the dashboard open. */
export function startAutoSync() {
  if (syncState.timer) return;
  const ms = Number(env("AUTO_SYNC_MS", "120000"));
  if (!Number.isFinite(ms) || ms < 15000) return; // 0 / tiny = disabled
  const tick = async () => {
    try {
      if (!isGoogleConfigured()) return;
      const tokens = loadTokens();
      if (!tokens?.refresh_token && !tokens?.access_token) return;
      if (!getSheetsConfig().sheetId) return;
      await syncProjectsFromSheet();
      syncState.lastAutoAt = new Date().toISOString();
    } catch (err) {
      console.error("[sheets] auto-sync failed:", err.message);
    }
  };
  syncState.timer = setInterval(tick, ms);
  syncState.timer.unref?.();
  setTimeout(tick, 5000).unref?.();
}

export function parseSpreadsheetId(input) {
  const raw = String(input || "").trim();
  if (!raw) return "";
  const m = raw.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
  if (m) return m[1];
  return /^[a-zA-Z0-9_-]{20,}$/.test(raw) ? raw : "";
}

/** Live tab list for a spreadsheet, with what would sync and what is new. */
export async function inspectSpreadsheet(spreadsheetId) {
  const config = getSheetsConfig();
  const id = spreadsheetId || config.sheetId;
  if (!id) throw new Error("No spreadsheet configured");
  const auth = await getAuthedClient();
  const sheets = google.sheets({ version: "v4", auth });
  const meta = await sheets.spreadsheets.get({
    spreadsheetId: id,
    fields: "properties.title,sheets.properties(sheetId,title,index)",
  });
  const tabs = (meta.data.sheets || [])
    .map((s) => ({
      gid: Number(s.properties?.sheetId),
      title: String(s.properties?.title || "").trim(),
      index: Number(s.properties?.index ?? 0),
    }))
    .filter((t) => t.title);
  // Read row 1 of every tab to check it has the columns the sync needs
  const formats = new Map();
  if (tabs.length) {
    try {
      const res = await sheets.spreadsheets.values.batchGet({
        spreadsheetId: id,
        ranges: tabs.map((t) => `${quoteSheetTitle(t.title)}!1:${HEADER_SCAN_ROWS}`),
        majorDimension: "ROWS",
      });
      (res.data.valueRanges || []).forEach((vr, i) => {
        if (tabs[i]) formats.set(tabs[i].gid, checkTabFormat(vr.values || []));
      });
    } catch (err) {
      console.warn("[sheets] could not read tab headers:", err.message);
    }
  }
  const sameSheet = id === config.sheetId;
  const effective = sameSheet ? config : { ...config, selectedGids: [], excludedGids: [], knownGids: [] };
  const willSync = new Set(selectTabsToSync(tabs, effective).map((t) => t.gid));
  return {
    spreadsheetId: id,
    title: meta.data.properties?.title || "",
    tabs: tabs.map((t) => ({
      ...t,
      isMonthTab: isMonthTab(t.title),
      willSync: willSync.has(t.gid),
      selected: effective.selectedGids.includes(t.gid),
      excluded: effective.excludedGids.includes(t.gid),
      isNew: sameSheet && effective.knownGids.length > 0 && !effective.knownGids.includes(t.gid),
      // null = headers could not be checked
      format: formats.get(t.gid) || null,
    })),
    format: SHEET_FORMAT,
  };
}

export function saveSheetSettings(patch) {
  return writeSheetConfig(patch);
}

/**
 * Values of the first tab whose title matches `test` (RegExp) in the configured spreadsheet.
 * Returns { title, gid, values } or null when no tab matches.
 */
export async function readTabByTitle(test) {
  const { sheetId } = getSheetsConfig();
  if (!sheetId) throw new Error("No spreadsheet configured. Choose one in Sheet settings.");
  const auth = await getAuthedClient();
  const sheets = google.sheets({ version: "v4", auth });
  const tabs = await listSheetTabs(sheets, sheetId);
  const tab = tabs.find((t) => test.test(t.title));
  if (!tab) return null;
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: sheetId,
    range: `${quoteSheetTitle(tab.title)}!A:Z`,
    majorDimension: "ROWS",
  });
  return { title: tab.title, gid: tab.gid, values: res.data.values || [] };
}

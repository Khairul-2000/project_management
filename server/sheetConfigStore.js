import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
export const SHEET_CONFIG_PATH = path.resolve(ROOT, "data/sheet-config.json");

function envValue(name, fallback = "") {
  return String(process.env[name] ?? fallback).trim();
}

/** First-run defaults come from .env; after that data/sheet-config.json wins. */
function defaultConfig() {
  const gid = Number(envValue("GOOGLE_SHEET_GID", ""));
  return {
    spreadsheetId: envValue("GOOGLE_SHEET_ID"),
    spreadsheetName: "",
    // Tabs picked explicitly (by Google's stable gid, so renames don't break the link)
    selectedGids: Number.isFinite(gid) && envValue("GOOGLE_SHEET_GID") ? [gid] : [],
    // Tabs the admin explicitly turned off (never auto-included)
    excludedGids: [],
    // Tabs the admin has already seen (anything else is flagged "new tab found")
    knownGids: [],
    // Auto-include tabs named "<Month> <Year>" or "STA <Month> <Year>"
    autoIncludeMonthTabs: true,
    // Legacy prefix rule (kept as an optional extra)
    tabPrefix: envValue("GOOGLE_SHEET_TAB_PREFIX", ""),
    updatedAt: null,
  };
}

function cleanGids(list) {
  if (!Array.isArray(list)) return [];
  return [...new Set(list.map(Number).filter((n) => Number.isFinite(n)))];
}

export function readSheetConfig() {
  const base = defaultConfig();
  try {
    if (!fs.existsSync(SHEET_CONFIG_PATH)) return base;
    const saved = JSON.parse(fs.readFileSync(SHEET_CONFIG_PATH, "utf8"));
    return {
      ...base,
      ...saved,
      selectedGids: cleanGids(saved.selectedGids ?? base.selectedGids),
      excludedGids: cleanGids(saved.excludedGids),
      knownGids: cleanGids(saved.knownGids),
      autoIncludeMonthTabs: saved.autoIncludeMonthTabs !== false,
    };
  } catch {
    return base;
  }
}

export function writeSheetConfig(patch) {
  const next = {
    ...readSheetConfig(),
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  next.selectedGids = cleanGids(next.selectedGids);
  next.excludedGids = cleanGids(next.excludedGids);
  next.knownGids = cleanGids(next.knownGids);
  next.autoIncludeMonthTabs = next.autoIncludeMonthTabs !== false;
  fs.mkdirSync(path.dirname(SHEET_CONFIG_PATH), { recursive: true });
  const tmp = `${SHEET_CONFIG_PATH}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, SHEET_CONFIG_PATH);
  return next;
}

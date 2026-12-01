import { useEffect, useState } from "react";
import { X, RefreshCw, Table2, AlertTriangle, FolderSearch } from "lucide-react";
import { useTheme } from "../lib/theme";
import { getSheetConfig, getSheetTabs, saveSheetConfig } from "../lib/db";
import { pickSpreadsheet } from "../lib/googlePicker";

/**
 * Super-admin settings: which spreadsheet feeds the dashboard and which tabs sync.
 * A tab syncs when it is ticked, or (auto-include on) when it is named "<Month> <Year>".
 */
export default function SheetSettingsModal({ canEdit, onClose, onSaved }) {
  const { colors } = useTheme();
  const [sheetInput, setSheetInput] = useState("");
  const [title, setTitle] = useState("");
  const [tabs, setTabs] = useState([]);
  const [autoInclude, setAutoInclude] = useState(true);
  const [selected, setSelected] = useState(new Set());
  const [excluded, setExcluded] = useState(new Set());
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [savedId, setSavedId] = useState("");
  const [status, setStatus] = useState(null);
  const [picking, setPicking] = useState(false);
  const [format, setFormat] = useState(null); // { required, recommended } from the server
  const [formatError, setFormatError] = useState(false);

  function showError(err) {
    setError(err.message);
    setFormatError(err.code === "SHEET_FORMAT");
    if (err.format) setFormat(err.format);
  }

  function applyTabs(list, auto, sel, exc) {
    setTabs(list);
    setSelected(new Set(sel));
    setExcluded(new Set(exc));
    setAutoInclude(auto);
  }

  async function load(id) {
    setLoading(true);
    setError("");
    setFormatError(false);
    try {
      const cfg = await getSheetConfig();
      const target = id || cfg.spreadsheetId;
      setSavedId(cfg.spreadsheetId || "");
      setStatus(cfg.status || null);
      setSheetInput(target || "");
      if (!target) {
        applyTabs([], cfg.autoIncludeMonthTabs, [], []);
        return;
      }
      const info = await getSheetTabs(id || undefined);
      setTitle(info.title);
      if (info.format) setFormat(info.format);
      applyTabs(info.tabs, cfg.autoIncludeMonthTabs, cfg.selectedGids, cfg.excludedGids);
    } catch (err) {
      showError(err);
      setTabs([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function choose() {
    setError("");
    setFormatError(false);
    setNote("");
    setPicking(true);
    try {
      const picked = await pickSpreadsheet();
      if (!picked) return;
      // Picking grants access to just this file; save it right away
      await saveSheetConfig({ spreadsheet: picked.id });
      setNote(`Connected “${picked.name}”. Choose the tabs below, then save.`);
      await load();
      onSaved?.();
    } catch (err) {
      showError(err);
    } finally {
      setPicking(false);
    }
  }

  function isBadFormat(t) {
    return Boolean(t.format && !t.format.ok);
  }

  // A tab's effective state from the current (unsaved) choices
  function willSync(t) {
    if (excluded.has(t.gid)) return false;
    if (selected.has(t.gid)) return true;
    return autoInclude && t.isMonthTab;
  }

  function toggle(t) {
    if (!canEdit) return;
    const on = willSync(t);
    // Wrong-format tabs can be unticked but not ticked
    if (!on && isBadFormat(t)) {
      setError(`“${t.title}” is not in the supported format: ${t.format.reason}.`);
      setFormatError(true);
      return;
    }
    const sel = new Set(selected);
    const exc = new Set(excluded);
    if (on) {
      sel.delete(t.gid);
      exc.add(t.gid);
    } else {
      exc.delete(t.gid);
      sel.add(t.gid);
    }
    setSelected(sel);
    setExcluded(exc);
  }

  async function save() {
    setBusy(true);
    setError("");
    setFormatError(false);
    setNote("");
    try {
      const changedSheet = sheetInput.trim() && sheetInput.trim() !== savedId;
      const payload = {
        spreadsheet: sheetInput.trim(),
        autoIncludeMonthTabs: autoInclude,
      };
      if (!changedSheet) {
        payload.selectedGids = [...selected];
        payload.excludedGids = [...excluded];
      }
      await saveSheetConfig(payload);
      setNote(changedSheet ? "Spreadsheet changed. Pick tabs, then save again." : "Saved. Sync will use these tabs.");
      await load();
      onSaved?.();
    } catch (err) {
      showError(err);
    } finally {
      setBusy(false);
    }
  }

  const input = {
    flex: 1,
    background: colors.panel2,
    border: `1px solid ${colors.border}`,
    borderRadius: 10,
    padding: "9px 12px",
    color: colors.text,
    fontSize: 13,
    outline: "none",
  };
  const syncing = tabs.filter(willSync).length;
  const checkedTabs = tabs.filter((t) => t.format);
  const noValidTab = checkedTabs.length > 0 && !checkedTabs.some((t) => t.format.ok);
  const badSyncing = tabs.filter((t) => willSync(t) && isBadFormat(t));
  const showFormatHelp = formatError || noValidTab || badSyncing.length > 0;

  return (
    <div
      style={{ position: "fixed", inset: 0, background: colors.overlay, zIndex: 60, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{ background: colors.panel, border: `1px solid ${colors.border}`, borderRadius: 20, width: 560, maxWidth: "100%", maxHeight: "90vh", overflow: "auto", padding: 22, color: colors.text, boxShadow: colors.shadow }}
      >
        <div style={{ display: "flex", alignItems: "center", marginBottom: 14 }}>
          <Table2 size={18} style={{ marginRight: 8 }} />
          <div className="disp" style={{ fontWeight: 800, fontSize: 17, flex: 1 }}>Google Sheet settings</div>
          <button onClick={onClose} style={{ background: "none", border: "none", color: colors.muted, cursor: "pointer" }}>
            <X size={18} />
          </button>
        </div>

        {status && status.connected && status.scopeOk === false ? (
          <div style={{ display: "flex", gap: 6, color: colors.wip, fontSize: 12.5, marginBottom: 12 }}>
            <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>
              Google is still connected with the old “all spreadsheets” permission. Use “Reconnect Google” in the sidebar,
              then choose your spreadsheet here, so the app only sees that one file.
            </span>
          </div>
        ) : null}
        {status && status.pickerReady === false ? (
          <div style={{ color: colors.wip, fontSize: 12.5, marginBottom: 12 }}>
            Add <code>GOOGLE_API_KEY</code> to <code>.env</code> to enable “Choose spreadsheet” (see README).
          </div>
        ) : null}

        {canEdit ? (
          <button
            type="button"
            onClick={choose}
            disabled={picking || (status && status.pickerReady === false)}
            style={{ display: "inline-flex", alignItems: "center", gap: 8, border: "none", background: colors.accent, color: "#fff", borderRadius: 10, padding: "10px 16px", cursor: "pointer", fontWeight: 800, fontSize: 13, marginBottom: 14, opacity: picking ? 0.7 : 1 }}
          >
            <FolderSearch size={15} /> {picking ? "Opening Google…" : title ? "Choose a different spreadsheet" : "Choose spreadsheet"}
          </button>
        ) : null}

        <label style={{ fontSize: 12, color: colors.muted, fontWeight: 600 }}>Spreadsheet link or ID</label>
        <div style={{ display: "flex", gap: 8, margin: "6px 0 4px" }}>
          <input
            style={input}
            value={sheetInput}
            disabled={!canEdit}
            placeholder="https://docs.google.com/spreadsheets/d/…"
            onChange={(e) => setSheetInput(e.target.value)}
          />
          <button
            type="button"
            disabled={loading || !sheetInput.trim()}
            onClick={() => load(sheetInput.trim())}
            style={{ border: `1px solid ${colors.border}`, background: colors.panel2, color: colors.text, borderRadius: 10, padding: "0 12px", cursor: "pointer", fontWeight: 700, fontSize: 12 }}
            title="Load tabs of this spreadsheet"
          >
            <RefreshCw size={13} className={loading ? "spin" : undefined} />
          </button>
        </div>
        {title ? <div style={{ fontSize: 12, color: colors.muted, marginBottom: 10 }}>{title}</div> : <div style={{ height: 10 }} />}

        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, margin: "6px 0 12px", cursor: canEdit ? "pointer" : "default" }}>
          <input type="checkbox" checked={autoInclude} disabled={!canEdit} onChange={(e) => setAutoInclude(e.target.checked)} />
          Auto-include new month tabs (named like “Nov 2026” or “STA Nov 2026”)
        </label>

        <div style={{ fontSize: 12, color: colors.muted, fontWeight: 600, marginBottom: 6 }}>
          Tabs ({syncing} will sync)
        </div>
        <div style={{ border: `1px solid ${colors.border}`, borderRadius: 12, overflow: "hidden" }}>
          {loading ? (
            <div style={{ padding: 14, fontSize: 13, color: colors.muted }}>Loading tabs…</div>
          ) : tabs.length === 0 ? (
            <div style={{ padding: 14, fontSize: 13, color: colors.muted }}>No tabs to show yet.</div>
          ) : (
            tabs.map((t) => (
              <label
                key={t.gid}
                style={{ display: "flex", alignItems: "center", gap: 10, padding: "9px 12px", borderTop: `1px solid ${colors.border}`, fontSize: 13, cursor: canEdit ? "pointer" : "default" }}
              >
                <input type="checkbox" checked={willSync(t)} disabled={!canEdit} onChange={() => toggle(t)} />
                <span style={{ flex: 1 }}>{t.title}</span>
                {isBadFormat(t) ? (
                  <span
                    title={t.format.reason}
                    style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 10.5, fontWeight: 800, color: colors.late, border: `1px solid ${colors.late}55`, borderRadius: 9999, padding: "1px 7px" }}
                  >
                    <AlertTriangle size={10} /> Wrong format
                  </span>
                ) : null}
                {t.isNew ? (
                  <span style={{ fontSize: 10.5, fontWeight: 800, color: colors.wip, border: `1px solid ${colors.wip}55`, borderRadius: 9999, padding: "1px 7px" }}>NEW</span>
                ) : null}
                {t.isMonthTab && !selected.has(t.gid) && autoInclude && !excluded.has(t.gid) ? (
                  <span style={{ fontSize: 10.5, color: colors.muted }}>auto</span>
                ) : null}
              </label>
            ))
          )}
        </div>

        {!error && noValidTab ? (
          <div style={{ display: "flex", gap: 6, alignItems: "center", color: colors.late, fontSize: 12.5, marginTop: 12 }}>
            <AlertTriangle size={14} /> This spreadsheet is not in the supported format: no tab has a “Project Name” column in row 1.
          </div>
        ) : null}
        {!error && !noValidTab && badSyncing.length ? (
          <div style={{ display: "flex", gap: 6, alignItems: "center", color: colors.wip, fontSize: 12.5, marginTop: 12 }}>
            <AlertTriangle size={14} /> {badSyncing.map((t) => `“${t.title}”`).join(", ")} will fail to sync (wrong format). Untick or fix the headers.
          </div>
        ) : null}
        {error ? (
          <div style={{ display: "flex", gap: 6, alignItems: "center", color: colors.late, fontSize: 12.5, marginTop: 12 }}>
            <AlertTriangle size={14} /> {error}
          </div>
        ) : null}
        {showFormatHelp ? (
          <div style={{ marginTop: 12, padding: "10px 12px", borderRadius: 12, border: `1px solid ${colors.border}`, background: colors.panel2, fontSize: 12.5, lineHeight: 1.5 }}>
            <div style={{ fontWeight: 800, marginBottom: 4 }}>Required sheet format</div>
            <div style={{ color: colors.muted }}>
              Each tab needs a header row within its first 10 rows (a title row above it is fine). Names are not
            case-sensitive.
            </div>
            <div style={{ marginTop: 6 }}>
              <b>Required:</b> {(format?.required || ["Project Name"]).join(", ")}
            </div>
            {format?.recommended?.length ? (
              <div style={{ marginTop: 2 }}>
                <b>Supported:</b> <span style={{ color: colors.muted }}>{format.recommended.join(", ")}</span>
              </div>
            ) : null}
            {format?.note ? <div style={{ marginTop: 2, color: colors.muted }}>{format.note}</div> : null}
          </div>
        ) : null}
        {note ? <div style={{ color: colors.delivered, fontSize: 12.5, marginTop: 12 }}>{note}</div> : null}
        {!canEdit ? <div style={{ color: colors.muted, fontSize: 12, marginTop: 12 }}>Only a super admin can change these settings.</div> : null}

        <div style={{ display: "flex", gap: 8, marginTop: 16, justifyContent: "flex-end" }}>
          <button onClick={onClose} style={{ border: `1px solid ${colors.border}`, background: colors.panel2, color: colors.text, borderRadius: 10, padding: "9px 16px", cursor: "pointer", fontWeight: 700, fontSize: 13 }}>
            Close
          </button>
          {canEdit ? (
            <button
              onClick={save}
              disabled={busy || loading}
              style={{ border: "none", background: colors.accent, color: "#fff", borderRadius: 10, padding: "9px 18px", cursor: "pointer", fontWeight: 800, fontSize: 13, opacity: busy ? 0.7 : 1 }}
            >
              {busy ? "Saving…" : "Save"}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

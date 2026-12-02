import { useMemo, useState } from "react";
import { X, AlertTriangle } from "lucide-react";
import { useTheme } from "../lib/theme";
import { fmtMoney } from "../lib/utils";

/**
 * Review step before importing the sheet's "Maintenance Project" tab.
 * data: { tab, members: [{ sheetName, userId, userName, exact }], projects: [...], users, clientProjects }
 */
export default function MaintenanceImportModal({ data, onClose, onImport }) {
  const { colors } = useTheme();
  const [memberMap, setMemberMap] = useState(() =>
    Object.fromEntries((data.members || []).map((m) => [m.sheetName, m.userId || ""]))
  );
  const [projects, setProjects] = useState(() =>
    (data.projects || []).map((p) => ({ ...p, include: true }))
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const included = projects.filter((p) => p.include);
  const exactById = useMemo(() => Object.fromEntries((data.members || []).map((m) => [m.sheetName, m.exact])), [data.members]);
  const setProject = (i, patch) => setProjects((list) => list.map((p, j) => (j === i ? { ...p, ...patch } : p)));

  async function submit() {
    setBusy(true);
    setError("");
    try {
      await onImport({
        members: memberMap,
        projects: projects.map((p) => ({
          include: p.include,
          projectName: p.projectName,
          clientProjectId: p.clientProjectId,
          sheetMembers: p.sheetMembers,
          remaining: p.remaining,
          note: p.note,
        })),
      });
    } catch (err) {
      setError(err.message || "Import failed");
      setBusy(false);
    }
  }

  const input = {
    background: colors.panel2,
    border: `1px solid ${colors.border}`,
    borderRadius: 8,
    padding: "5px 8px",
    color: colors.text,
    fontSize: 12,
    outline: "none",
    minWidth: 0,
    boxSizing: "border-box",
  };
  const th = { textAlign: "left", padding: "8px 10px", fontSize: 10.5, fontWeight: 800, textTransform: "uppercase", letterSpacing: 0.5, color: colors.muted, borderBottom: `1px solid ${colors.border}`, whiteSpace: "nowrap", position: "sticky", top: 0, background: colors.panel };
  const td = { padding: "7px 10px", borderBottom: `1px solid ${colors.border}`, fontSize: 12.5, verticalAlign: "top" };

  return (
    <div
      style={{ position: "fixed", inset: 0, background: colors.overlay, zIndex: 70, display: "grid", placeItems: "center", padding: 16 }}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{ background: colors.panel, color: colors.text, border: `1px solid ${colors.border}`, borderRadius: 20, width: 1000, maxWidth: "100%", maxHeight: "90vh", display: "flex", flexDirection: "column", padding: 20, gap: 14, boxShadow: colors.shadow, boxSizing: "border-box" }}
      >
        <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
          <div style={{ flex: 1 }}>
            <div className="disp" style={{ fontSize: 18, fontWeight: 800 }}>Import maintenance from “{data.tab}”</div>
            <div style={{ fontSize: 12.5, color: colors.muted }}>
              Check who each sheet name is and which project each row is, then import. Importing adds projects and members; it never removes anything, so you can run it again later.
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" style={{ background: "none", border: "none", color: colors.muted, cursor: "pointer" }}>
            <X size={18} />
          </button>
        </div>

        <div style={{ overflowY: "auto", display: "flex", flexDirection: "column", gap: 14, minHeight: 0 }}>
          <div>
            <div style={{ fontSize: 12, fontWeight: 800, marginBottom: 6 }}>People in the sheet</div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))", gap: 8 }}>
              {(data.members || []).map((m) => {
                const value = memberMap[m.sheetName] ?? "";
                const check = value && value === m.userId && !exactById[m.sheetName];
                return (
                  <label key={m.sheetName} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, minWidth: 0 }}>
                    <span style={{ flex: "0 0 130px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={m.sheetName}>
                      {m.sheetName}
                    </span>
                    <select
                      id={`imp-member-${m.sheetName}`}
                      value={value}
                      onChange={(e) => setMemberMap({ ...memberMap, [m.sheetName]: e.target.value })}
                      style={{ ...input, flex: 1, cursor: "pointer", borderColor: check || !value ? colors.wip : colors.border }}
                    >
                      <option value="">No account (keep the name only)</option>
                      <option value="-">Skip this person</option>
                      {(data.users || [])
                        // Active accounts only; keep a disabled account the sheet name already matched
                        .filter((u) => u.active !== false || u.id === m.userId)
                        .map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.name}
                            {u.active === false ? " (disabled)" : ""}
                          </option>
                        ))}
                    </select>
                    {check ? <span style={{ fontSize: 10.5, fontWeight: 800, color: colors.wip }}>CHECK</span> : null}
                  </label>
                );
              })}
            </div>
          </div>

          <div style={{ border: `1px solid ${colors.border}`, borderRadius: 12, overflow: "auto", maxHeight: "48vh" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 820 }}>
              <thead>
                <tr>
                  <th style={th}>
                    <input
                      type="checkbox"
                      aria-label="Include all"
                      checked={included.length === projects.length}
                      onChange={(e) => setProjects((l) => l.map((p) => ({ ...p, include: e.target.checked })))}
                    />
                  </th>
                  <th style={th}>Project</th>
                  <th style={th}>Linked dashboard project</th>
                  <th style={th}>Members</th>
                  <th style={th}>Remaining</th>
                  <th style={th}>Note</th>
                </tr>
              </thead>
              <tbody>
                {projects.map((p, i) => (
                  <tr key={p.key} style={{ opacity: p.include ? 1 : 0.5 }}>
                    <td style={td}>
                      <input type="checkbox" aria-label={`Include ${p.projectName}`} checked={p.include} onChange={(e) => setProject(i, { include: e.target.checked })} />
                    </td>
                    <td style={{ ...td, minWidth: 160 }}>
                      <input id={`imp-name-${i}`} value={p.projectName} onChange={(e) => setProject(i, { projectName: e.target.value })} style={{ ...input, width: "100%" }} />
                      <div style={{ fontSize: 10.5, color: colors.muted, marginTop: 2 }}>
                        Sheet: {p.sheetNames.join(" / ")}
                        {p.existingId ? " · already tracked, will merge" : ""}
                      </div>
                    </td>
                    <td style={{ ...td, minWidth: 190 }}>
                      <select
                        id={`imp-link-${i}`}
                        value={p.clientProjectId || ""}
                        onChange={(e) => {
                          const cp = (data.clientProjects || []).find((c) => c.id === e.target.value);
                          setProject(i, { clientProjectId: e.target.value, ...(cp ? { projectName: cp.projectName } : {}) });
                        }}
                        style={{ ...input, width: "100%", cursor: "pointer", borderColor: p.clientProjectId ? colors.border : colors.wip }}
                      >
                        <option value="">Not in the dashboard yet</option>
                        {(data.clientProjects || []).map((cp) => (
                          <option key={cp.id} value={cp.id}>
                            {cp.projectName}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td style={{ ...td, color: p.sheetMembers.length ? colors.text : colors.muted }}>
                      {p.sheetMembers.length ? p.sheetMembers.join(", ") : "Unassigned"}
                    </td>
                    <td style={{ ...td, whiteSpace: "nowrap" }}>{p.remaining != null ? fmtMoney(p.remaining) : "—"}</td>
                    <td style={{ ...td, color: colors.muted, maxWidth: 240 }}>{p.note || ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {error ? (
          <div style={{ display: "flex", gap: 6, alignItems: "center", color: colors.late, fontSize: 12.5 }}>
            <AlertTriangle size={14} /> {error}
          </div>
        ) : null}
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", alignItems: "center" }}>
          <span style={{ fontSize: 12, color: colors.muted, marginRight: "auto" }}>
            {included.length} of {projects.length} projects selected
          </span>
          <button type="button" onClick={onClose} style={{ border: `1px solid ${colors.border}`, background: colors.panel2, color: colors.text, borderRadius: 10, padding: "8px 16px", fontWeight: 700, fontSize: 13, cursor: "pointer" }}>
            Cancel
          </button>
          <button
            type="button"
            onClick={submit}
            disabled={busy || !included.length}
            style={{ border: "none", background: colors.accent, color: colors.onAccent, borderRadius: 10, padding: "8px 18px", fontWeight: 800, fontSize: 13, cursor: busy ? "default" : "pointer", opacity: busy || !included.length ? 0.6 : 1 }}
          >
            {busy ? "Importing…" : `Import ${included.length} projects`}
          </button>
        </div>
      </div>
    </div>
  );
}

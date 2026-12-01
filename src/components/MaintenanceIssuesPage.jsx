import { useMemo, useState } from "react";
import { Search, Plus, Wrench, AlertTriangle, X } from "lucide-react";
import { useTheme } from "../lib/theme";
import { formatShortDate, isIssue, isMaintenance, phaseTypeOf } from "../lib/phaseTypes";
import { statusOf } from "../lib/utils";
import { IssueBadge, TypePill } from "./PhaseTypeControls";

const STATUS_LABEL = { wip: "WIP", delivered: "Delivered", cancelled: "Cancelled" };

function memberNames(p) {
  const names = (p.teamMembers || []).map((m) => m?.name).filter(Boolean);
  return names.length ? names.join(", ") : "—";
}

function matches(p, q) {
  if (!q) return true;
  return [p.projectName, p.phase, p.orderId, memberNames(p), p.maintenance?.note, p.issue?.reason]
    .filter(Boolean)
    .some((v) => String(v).toLowerCase().includes(q));
}

/**
 * Sidebar page listing maintenance phases (mode="maintenance") or issue phases (mode="issues").
 * Admins view; the super admin (canEdit) can change notes/reasons, move phases, add and resolve.
 */
export default function MaintenanceIssuesPage({ mode, projects = [], canEdit, onOpenPhase, onClassify }) {
  const { colors, card } = useTheme();
  const isIssuesMode = mode === "issues";
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState(null); // { id, text }
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [adding, setAdding] = useState(false);
  const [addProject, setAddProject] = useState(""); // project name key
  const [addPhaseId, setAddPhaseId] = useState("");
  const [addText, setAddText] = useState("");

  const inList = isIssuesMode ? isIssue : isMaintenance;

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = projects.filter(inList).filter((p) => matches(p, q));
    const dateOf = (p) => (isIssuesMode ? p.issue?.flaggedAt : p.maintenance?.startedAt) || "";
    return list.sort((a, b) => String(dateOf(b)).localeCompare(String(dateOf(a))));
  }, [projects, query, isIssuesMode, inList]);

  // Phases that can still be added, grouped by project for the two dropdowns
  const addableByProject = useMemo(() => {
    const map = new Map();
    for (const p of projects) {
      if (inList(p)) continue;
      const key = String(p.projectName || "Untitled").trim().toLowerCase();
      if (!map.has(key)) map.set(key, { name: p.projectName || "Untitled", phases: [] });
      map.get(key).phases.push(p);
    }
    return [...map.entries()].sort((a, b) => a[1].name.localeCompare(b[1].name));
  }, [projects, inList]);
  const addPhases = addableByProject.find(([key]) => key === addProject)?.[1].phases || [];
  const addPick = addPhases.find((p) => String(p.id) === addPhaseId) || null;

  function resetAdd() {
    setAdding(false);
    setAddProject("");
    setAddPhaseId("");
    setAddText("");
  }

  async function run(id, payload, okMsg) {
    setBusyId(id);
    setError("");
    setStatus("");
    try {
      await onClassify(id, payload);
      setStatus(okMsg);
      return true;
    } catch (err) {
      setError(err.message || "Could not update");
      return false;
    } finally {
      setBusyId("");
    }
  }

  async function saveEdit(p) {
    const text = editing.text.trim();
    if (isIssuesMode && !text) {
      setError("Give a reason for the issue.");
      return;
    }
    const ok = await run(
      p.id,
      isIssuesMode ? { issue: { reason: text } } : { phaseType: "maintenance", maintenanceNote: text },
      isIssuesMode ? "Reason updated" : "Note updated"
    );
    if (ok) setEditing(null);
  }

  async function saveAdd() {
    if (!addPick) return;
    const text = addText.trim();
    if (isIssuesMode && !text) {
      setError("Give a reason for the issue.");
      return;
    }
    const ok = await run(
      addPick.id,
      isIssuesMode ? { issue: { reason: text } } : { phaseType: "maintenance", maintenanceNote: text },
      isIssuesMode ? `Flagged “${addPick.projectName}” as an issue` : `Moved “${addPick.projectName}” to maintenance`
    );
    if (ok) resetAdd();
  }

  const Icon = isIssuesMode ? AlertTriangle : Wrench;
  const tone = isIssuesMode ? colors.late : colors.wip;
  const th = {
    textAlign: "left",
    padding: "10px 12px",
    fontSize: 11,
    fontWeight: 800,
    textTransform: "uppercase",
    letterSpacing: 0.5,
    color: colors.muted,
    borderBottom: `1px solid ${colors.border}`,
    whiteSpace: "nowrap",
  };
  const td = { padding: "10px 12px", borderBottom: `1px solid ${colors.border}`, fontSize: 13, verticalAlign: "top" };
  const inputStyle = {
    background: colors.panel2,
    border: `1px solid ${colors.border}`,
    borderRadius: 8,
    padding: "7px 10px",
    color: colors.text,
    fontSize: 12.5,
    outline: "none",
    minWidth: 0,
  };
  const smallBtn = {
    border: `1px solid ${colors.border}`,
    background: colors.panel2,
    color: colors.text,
    borderRadius: 8,
    padding: "4px 9px",
    fontSize: 11.5,
    fontWeight: 700,
    cursor: "pointer",
    whiteSpace: "nowrap",
  };
  const primaryBtn = { ...smallBtn, border: "none", background: colors.accent, color: colors.onAccent };

  return (
    <div style={{ padding: "20px 24px 64px", maxWidth: 1440, margin: "0 auto", width: "100%", boxSizing: "border-box" }}>
      <div style={{ ...card, padding: 20, display: "flex", flexDirection: "column", gap: 14 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <div style={{ width: 38, height: 38, borderRadius: 12, display: "grid", placeItems: "center", background: `${tone}22`, color: tone }}>
            <Icon size={18} />
          </div>
          <div style={{ flex: 1, minWidth: 200 }}>
            <div className="disp" style={{ fontSize: 18, fontWeight: 800 }}>
              {isIssuesMode ? "Issue phases" : "Maintenance phases"}{" "}
              <span style={{ color: colors.muted, fontWeight: 700 }}>{projects.filter(inList).length}</span>
            </div>
            <div style={{ fontSize: 12.5, color: colors.muted }}>
              {isIssuesMode
                ? "Phases the super admin has flagged as an issue."
                : "Phases team members have moved to maintenance from their account."}
              {canEdit ? "" : " View only: the super admin makes changes here."}
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, ...inputStyle, padding: "6px 10px", width: 260, maxWidth: "100%" }}>
            <Search size={14} color={colors.muted} />
            <input
              placeholder="Search project, phase, member…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              style={{ background: "none", border: "none", outline: "none", color: colors.text, fontSize: 12.5, width: "100%" }}
            />
          </div>
          {canEdit ? (
            <button type="button" onClick={() => (adding ? resetAdd() : setAdding(true))} style={{ ...primaryBtn, display: "inline-flex", alignItems: "center", gap: 6, padding: "8px 14px", fontSize: 12.5 }}>
              {adding ? <X size={14} /> : <Plus size={14} />}
              {adding ? "Cancel" : isIssuesMode ? "Add issue" : "Add maintenance"}
            </button>
          ) : null}
        </div>

        {adding && canEdit ? (
          <div style={{ border: `1px solid ${colors.border}`, borderRadius: 12, padding: 12, display: "flex", flexDirection: "column", gap: 8, background: colors.panel2 }}>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <select
                id="add-project"
                autoFocus
                value={addProject}
                onChange={(e) => {
                  setAddProject(e.target.value);
                  const phases = addableByProject.find(([key]) => key === e.target.value)?.[1].phases || [];
                  setAddPhaseId(phases.length === 1 ? String(phases[0].id) : "");
                }}
                style={{ ...inputStyle, flex: "1 1 220px", background: colors.panel, cursor: "pointer" }}
              >
                <option value="">Select project…</option>
                {addableByProject.map(([key, g]) => (
                  <option key={key} value={key}>
                    {g.name} ({g.phases.length})
                  </option>
                ))}
              </select>
              <select
                id="add-phase"
                value={addPhaseId}
                disabled={!addProject}
                onChange={(e) => setAddPhaseId(e.target.value)}
                style={{ ...inputStyle, flex: "1 1 220px", background: colors.panel, cursor: addProject ? "pointer" : "not-allowed" }}
              >
                <option value="">{addProject ? "Select phase…" : "Select a project first"}</option>
                {addPhases.map((p) => (
                  <option key={p.id} value={String(p.id)}>
                    {p.phase || "Phase"}
                    {p.orderId ? ` · ${p.orderId}` : ""} · {STATUS_LABEL[statusOf(p)] || "WIP"}
                    {isIssuesMode && isMaintenance(p) ? " · Maintenance" : ""}
                  </option>
                ))}
              </select>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <input
                id="add-text"
                value={addText}
                maxLength={500}
                placeholder={isIssuesMode ? "Reason (required)" : "Maintenance note (optional)"}
                onChange={(e) => setAddText(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && saveAdd()}
                style={{ ...inputStyle, flex: "1 1 260px", background: colors.panel }}
              />
              <button
                type="button"
                disabled={!addPick || busyId === addPick?.id}
                onClick={saveAdd}
                style={{ ...primaryBtn, padding: "7px 14px", fontSize: 12.5, opacity: addPick ? 1 : 0.5, cursor: addPick ? "pointer" : "not-allowed" }}
              >
                {addPick && busyId === addPick.id ? "Saving…" : isIssuesMode ? "Flag as issue" : "Move to maintenance"}
              </button>
            </div>
          </div>
        ) : null}

        {error ? (
          <div style={{ display: "flex", gap: 6, alignItems: "center", color: colors.late, fontSize: 12.5 }}>
            <AlertTriangle size={14} /> {error}
          </div>
        ) : null}
        {status ? <div style={{ color: colors.delivered, fontSize: 12.5 }}>{status}</div> : null}

        <div style={{ overflowX: "auto", border: `1px solid ${colors.border}`, borderRadius: 12 }}>
          <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 760 }}>
            <thead>
              <tr>
                <th style={th}>Project</th>
                <th style={th}>Phase</th>
                <th style={th}>Members</th>
                {isIssuesMode ? <th style={th}>Type</th> : null}
                <th style={th}>{isIssuesMode ? "Flagged on" : "Since"}</th>
                <th style={th}>{isIssuesMode ? "Reason" : "Note"}</th>
                <th style={th}>Status</th>
                {canEdit ? <th style={th} /> : null}
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => {
                const isEditing = editing?.id === p.id;
                const busy = busyId === p.id;
                const text = isIssuesMode ? p.issue?.reason : p.maintenance?.note;
                const by = isIssuesMode ? p.issue?.flaggedByName : p.maintenance?.setByName;
                return (
                  <tr key={p.id} style={{ opacity: busy ? 0.6 : 1 }}>
                    <td style={td}>
                      <button
                        type="button"
                        onClick={() => onOpenPhase(p.id)}
                        style={{ background: "none", border: "none", padding: 0, color: colors.text, fontWeight: 700, fontSize: 13, cursor: "pointer", textAlign: "left" }}
                        onMouseEnter={(e) => (e.currentTarget.style.textDecoration = "underline")}
                        onMouseLeave={(e) => (e.currentTarget.style.textDecoration = "none")}
                      >
                        {p.projectName || "Untitled"}
                      </button>
                      <div style={{ fontSize: 11.5, color: colors.muted }}>{p.orderId || ""}</div>
                    </td>
                    <td style={td}>
                      {p.phase || "—"} {!isIssuesMode && isIssue(p) ? <IssueBadge issue={p.issue} compact /> : null}
                    </td>
                    <td style={{ ...td, color: colors.muted, maxWidth: 220 }}>{memberNames(p)}</td>
                    {isIssuesMode ? (
                      <td style={td}>
                        <TypePill type={phaseTypeOf(p)} />
                      </td>
                    ) : null}
                    <td style={{ ...td, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
                      {formatShortDate(isIssuesMode ? p.issue?.flaggedAt : p.maintenance?.startedAt) || "—"}
                      {by ? <div style={{ fontSize: 11.5, color: colors.muted }}>by {by}</div> : null}
                    </td>
                    <td style={{ ...td, minWidth: 220 }}>
                      {isEditing ? (
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                          <input
                            autoFocus
                            value={editing.text}
                            maxLength={500}
                            onChange={(e) => setEditing({ id: p.id, text: e.target.value })}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") saveEdit(p);
                              if (e.key === "Escape") setEditing(null);
                            }}
                            style={{ ...inputStyle, flex: "1 1 160px" }}
                          />
                          <button type="button" style={primaryBtn} onClick={() => saveEdit(p)}>
                            Save
                          </button>
                          <button type="button" style={smallBtn} onClick={() => setEditing(null)}>
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <span style={{ color: text ? colors.text : colors.muted }}>{text || "No note"}</span>
                      )}
                    </td>
                    <td style={{ ...td, whiteSpace: "nowrap" }}>{STATUS_LABEL[statusOf(p)] || "WIP"}</td>
                    {canEdit ? (
                      <td style={{ ...td, whiteSpace: "nowrap" }}>
                        {!isEditing ? (
                          <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
                            <button type="button" style={smallBtn} disabled={busy} onClick={() => setEditing({ id: p.id, text: text || "" })}>
                              {isIssuesMode ? "Edit reason" : "Edit note"}
                            </button>
                            <button
                              type="button"
                              style={smallBtn}
                              disabled={busy}
                              onClick={() =>
                                run(
                                  p.id,
                                  isIssuesMode ? { issue: null } : { phaseType: "running" },
                                  isIssuesMode ? `Resolved “${p.projectName}”` : `Moved “${p.projectName}” back to running`
                                )
                              }
                            >
                              {isIssuesMode ? "Resolve" : "Move to running"}
                            </button>
                          </div>
                        ) : null}
                      </td>
                    ) : null}
                  </tr>
                );
              })}
              {!rows.length ? (
                <tr>
                  <td colSpan={8} style={{ ...td, textAlign: "center", color: colors.muted, padding: 28 }}>
                    {query.trim()
                      ? "No phase matches your search."
                      : isIssuesMode
                        ? canEdit
                          ? "No issues. Use “Add issue” to flag a phase."
                          : "No issues flagged."
                        : "No phases in maintenance yet. Team members move their phases here from their Profile page."}
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

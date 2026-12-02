import { useMemo, useState } from "react";
import { Search, Plus, AlertTriangle, X } from "lucide-react";
import { useTheme } from "../lib/theme";
import { formatShortDate, isIssue } from "../lib/issues";
import { statusOf } from "../lib/utils";
import { createStandaloneIssue, deleteStandaloneIssue, updateStandaloneIssue } from "../lib/db";

const STATUS_LABEL = { wip: "WIP", delivered: "Delivered", cancelled: "Cancelled" };
const OTHER_PHASE = "__other";

function memberNames(p) {
  const names = (p.teamMembers || []).map((m) => m?.name).filter(Boolean);
  return names.length ? names.join(", ") : "—";
}

/**
 * Sidebar page listing issues. Two kinds, shown together:
 *  - phase issues: flagged on a dashboard phase (`phase.issue`)
 *  - standalone issues: a typed project / phase that is not in the dashboard
 * Admins view; the super admin (canEdit) adds, edits the reason and resolves.
 */
export default function IssuesPage({ projects = [], standalone = [], canEdit, onOpenPhase, onClassify, onStandaloneChanged }) {
  const { colors, card } = useTheme();
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState(null); // { key, text }
  const [busyKey, setBusyKey] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [adding, setAdding] = useState(false);
  const [projectInput, setProjectInput] = useState(""); // typed / picked project name or order ID
  const [addProject, setAddProject] = useState(""); // matched dashboard project key ("" = typed project)
  const [addPhaseId, setAddPhaseId] = useState(""); // a phase id, OTHER_PHASE, or ""
  const [phaseText, setPhaseText] = useState(""); // typed phase when not a dashboard phase
  const [reason, setReason] = useState("");

  // One row shape for both kinds
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const phaseRows = projects.filter(isIssue).map((p) => ({
      key: `p:${p.id}`,
      kind: "phase",
      phaseRecord: p,
      projectName: p.projectName,
      orderId: p.orderId,
      phase: p.phase,
      members: memberNames(p),
      status: STATUS_LABEL[statusOf(p)] || "WIP",
      reason: p.issue.reason,
      flaggedAt: p.issue.flaggedAt,
      flaggedByName: p.issue.flaggedByName,
    }));
    const standaloneRows = standalone.map((i) => ({
      key: `s:${i.id}`,
      kind: "standalone",
      issueId: i.id,
      projectName: i.projectName,
      orderId: "",
      phase: i.phase,
      members: "—",
      status: "—",
      reason: i.reason,
      flaggedAt: i.flaggedAt,
      flaggedByName: i.flaggedByName,
    }));
    return [...phaseRows, ...standaloneRows]
      .filter(
        (r) =>
          !q ||
          [r.projectName, r.phase, r.orderId, r.members, r.reason].filter(Boolean).some((v) => String(v).toLowerCase().includes(q))
      )
      .sort((a, b) => String(b.flaggedAt || "").localeCompare(String(a.flaggedAt || "")));
  }, [projects, standalone, query]);

  // Dashboard phases that can still be flagged, grouped by project for suggestions
  const addableByProject = useMemo(() => {
    const map = new Map();
    for (const p of projects) {
      if (isIssue(p)) continue;
      const key = String(p.projectName || "Untitled").trim().toLowerCase();
      if (!map.has(key)) map.set(key, { name: p.projectName || "Untitled", phases: [] });
      map.get(key).phases.push(p);
    }
    return [...map.entries()].sort((a, b) => a[1].name.localeCompare(b[1].name));
  }, [projects]);
  const addPhases = addableByProject.find(([key]) => key === addProject)?.[1].phases || [];
  const addPick = addPhases.find((p) => String(p.id) === addPhaseId) || null;
  // Typed project, or "Other phase" on a dashboard project -> standalone issue
  const isStandalone = !addPick;

  /** Project box: a dashboard project name, an order ID, or any typed name. */
  function onProjectInput(value) {
    setProjectInput(value);
    const v = value.trim().toLowerCase().replace(/^#/, "");
    let key = addableByProject.some(([k]) => k === v) ? v : "";
    let phaseId = "";
    if (!key && v) {
      for (const [k, g] of addableByProject) {
        const hit = g.phases.find((p) => String(p.orderId || "").toLowerCase().replace(/^#/, "") === v);
        if (hit) {
          key = k;
          phaseId = String(hit.id);
          break;
        }
      }
    }
    setAddProject(key);
    const phases = addableByProject.find(([k]) => k === key)?.[1].phases || [];
    setAddPhaseId(phaseId || (phases.length === 1 ? String(phases[0].id) : ""));
  }

  function resetAdd() {
    setAdding(false);
    setProjectInput("");
    setAddProject("");
    setAddPhaseId("");
    setPhaseText("");
    setReason("");
  }

  async function run(key, fn, okMsg) {
    setBusyKey(key);
    setError("");
    setStatus("");
    try {
      await fn();
      setStatus(okMsg);
      return true;
    } catch (err) {
      setError(err.message || "Could not update");
      return false;
    } finally {
      setBusyKey("");
    }
  }

  const changeStandalone = async (fn) => {
    await fn();
    await onStandaloneChanged?.();
  };

  async function saveEdit(row) {
    const text = editing.text.trim();
    if (!text) {
      setError("Give a reason for the issue.");
      return;
    }
    const ok = await run(
      row.key,
      () =>
        row.kind === "phase"
          ? onClassify(row.phaseRecord.id, { issue: { reason: text } })
          : changeStandalone(() => updateStandaloneIssue(row.issueId, { reason: text })),
      "Reason updated"
    );
    if (ok) setEditing(null);
  }

  function resolve(row) {
    return run(
      row.key,
      () =>
        row.kind === "phase"
          ? onClassify(row.phaseRecord.id, { issue: null })
          : changeStandalone(() => deleteStandaloneIssue(row.issueId)),
      `Resolved “${row.projectName}”`
    );
  }

  async function saveAdd() {
    const text = reason.trim();
    const projectName = addProject
      ? addableByProject.find(([k]) => k === addProject)?.[1].name
      : projectInput.trim().replace(/^#/, "");
    if (!projectName) {
      setError("Type or pick a project.");
      return;
    }
    if (!text) {
      setError("Give a reason for the issue.");
      return;
    }
    const ok = addPick
      ? await run(addPick.id, () => onClassify(addPick.id, { issue: { reason: text } }), `Flagged “${addPick.projectName}” as an issue`)
      : await run(
          "new",
          () => changeStandalone(() => createStandaloneIssue({ projectName, phase: phaseText, reason: text })),
          `Added an issue for “${projectName}”`
        );
    if (ok) resetAdd();
  }

  const tone = colors.late;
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
    boxSizing: "border-box",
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
  const canSave = Boolean((addProject || projectInput.trim()) && reason.trim());

  return (
    <div style={{ padding: "20px 24px 64px", maxWidth: 1440, margin: "0 auto", width: "100%", boxSizing: "border-box" }}>
      <div style={{ ...card, padding: 20, display: "flex", flexDirection: "column", gap: 14 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <div style={{ width: 38, height: 38, borderRadius: 12, display: "grid", placeItems: "center", background: `${tone}22`, color: tone }}>
            <AlertTriangle size={18} />
          </div>
          <div style={{ flex: 1, minWidth: 200 }}>
            <div className="disp" style={{ fontSize: 18, fontWeight: 800 }}>
              Issues <span style={{ color: colors.muted, fontWeight: 700 }}>{projects.filter(isIssue).length + standalone.length}</span>
            </div>
            <div style={{ fontSize: 12.5, color: colors.muted }}>
              Projects and phases the super admin has flagged as an issue.
              {canEdit ? "" : " View only: the super admin makes changes here."}
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, ...inputStyle, padding: "6px 10px", width: 260, maxWidth: "100%" }}>
            <Search size={14} color={colors.muted} />
            <input
              id="issues-search"
              placeholder="Search project, phase, member…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              style={{ background: "none", border: "none", outline: "none", color: colors.text, fontSize: 12.5, width: "100%" }}
            />
          </div>
          {canEdit ? (
            <button type="button" onClick={() => (adding ? resetAdd() : setAdding(true))} style={{ ...primaryBtn, display: "inline-flex", alignItems: "center", gap: 6, padding: "8px 14px", fontSize: 12.5 }}>
              {adding ? <X size={14} /> : <Plus size={14} />}
              {adding ? "Cancel" : "Add issue"}
            </button>
          ) : null}
        </div>

        {adding && canEdit ? (
          <div style={{ border: `1px solid ${colors.border}`, borderRadius: 12, padding: 12, display: "flex", flexDirection: "column", gap: 8, background: colors.panel2 }}>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <div style={{ flex: "1 1 220px", display: "flex", flexDirection: "column", gap: 3, minWidth: 0 }}>
                <input
                  id="add-project"
                  autoFocus
                  list="issue-project-options"
                  value={projectInput}
                  placeholder="Type any project, pick one, or an order ID"
                  onChange={(e) => onProjectInput(e.target.value)}
                  style={{ ...inputStyle, background: colors.panel }}
                />
                <datalist id="issue-project-options">
                  {addableByProject.map(([key, g]) => (
                    <option key={key} value={g.name}>
                      {g.phases.length} phase{g.phases.length === 1 ? "" : "s"}
                    </option>
                  ))}
                </datalist>
                {projectInput.trim() ? (
                  <span style={{ fontSize: 11.5, color: addProject ? colors.delivered : colors.muted }}>
                    {addProject ? "Dashboard project. Pick a phase, or type another one." : "Not in the dashboard: saved as a typed issue."}
                  </span>
                ) : null}
              </div>

              <div style={{ flex: "1 1 220px", display: "flex", flexDirection: "column", gap: 6, minWidth: 0 }}>
                {addProject ? (
                  <select
                    id="add-phase"
                    value={addPhaseId}
                    onChange={(e) => setAddPhaseId(e.target.value)}
                    style={{ ...inputStyle, background: colors.panel, cursor: "pointer" }}
                  >
                    <option value="">Select phase…</option>
                    {addPhases.map((p) => (
                      <option key={p.id} value={String(p.id)}>
                        {p.phase || "Phase"}
                        {p.orderId ? ` · ${p.orderId}` : ""} · {STATUS_LABEL[statusOf(p)] || "WIP"}
                      </option>
                    ))}
                    <option value={OTHER_PHASE}>Other: type a phase…</option>
                  </select>
                ) : null}
                {!addProject || addPhaseId === OTHER_PHASE || (addProject && !addPhaseId) ? (
                  <input
                    id="add-phase-text"
                    value={phaseText}
                    maxLength={200}
                    placeholder="Phase (optional, any text)"
                    onChange={(e) => setPhaseText(e.target.value)}
                    style={{ ...inputStyle, background: colors.panel }}
                  />
                ) : null}
              </div>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <input
                id="add-reason"
                value={reason}
                maxLength={500}
                placeholder="Reason (required)"
                onChange={(e) => setReason(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && canSave && saveAdd()}
                style={{ ...inputStyle, flex: "1 1 260px", background: colors.panel }}
              />
              <button
                type="button"
                disabled={!canSave || Boolean(busyKey)}
                onClick={saveAdd}
                style={{ ...primaryBtn, padding: "7px 14px", fontSize: 12.5, opacity: canSave ? 1 : 0.5, cursor: canSave ? "pointer" : "not-allowed" }}
              >
                {busyKey ? "Saving…" : isStandalone ? "Add issue" : "Flag phase as issue"}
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
                <th style={th}>Flagged on</th>
                <th style={th}>Reason</th>
                <th style={th}>Status</th>
                {canEdit ? <th style={th} /> : null}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const isEditing = editing?.key === row.key;
                const busy = busyKey === row.key;
                return (
                  <tr key={row.key} style={{ opacity: busy ? 0.6 : 1 }}>
                    <td style={td}>
                      {row.kind === "phase" ? (
                        <button
                          type="button"
                          onClick={() => onOpenPhase(row.phaseRecord.id)}
                          style={{ background: "none", border: "none", padding: 0, color: colors.text, fontWeight: 700, fontSize: 13, cursor: "pointer", textAlign: "left" }}
                          onMouseEnter={(e) => (e.currentTarget.style.textDecoration = "underline")}
                          onMouseLeave={(e) => (e.currentTarget.style.textDecoration = "none")}
                        >
                          {row.projectName || "Untitled"}
                        </button>
                      ) : (
                        <span style={{ fontWeight: 700 }}>{row.projectName}</span>
                      )}
                      <div style={{ fontSize: 11.5, color: colors.muted }}>
                        {row.kind === "phase" ? row.orderId || "" : "Typed, not in the dashboard"}
                      </div>
                    </td>
                    <td style={td}>{row.phase || "—"}</td>
                    <td style={{ ...td, color: colors.muted, maxWidth: 220 }}>{row.members}</td>
                    <td style={{ ...td, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
                      {formatShortDate(row.flaggedAt) || "—"}
                      {row.flaggedByName ? <div style={{ fontSize: 11.5, color: colors.muted }}>by {row.flaggedByName}</div> : null}
                    </td>
                    <td style={{ ...td, minWidth: 220 }}>
                      {isEditing ? (
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                          <input
                            id={`issue-edit-${row.key}`}
                            autoFocus
                            value={editing.text}
                            maxLength={500}
                            onChange={(e) => setEditing({ key: row.key, text: e.target.value })}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") saveEdit(row);
                              if (e.key === "Escape") setEditing(null);
                            }}
                            style={{ ...inputStyle, flex: "1 1 160px" }}
                          />
                          <button type="button" style={primaryBtn} onClick={() => saveEdit(row)}>
                            Save
                          </button>
                          <button type="button" style={smallBtn} onClick={() => setEditing(null)}>
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <span>{row.reason}</span>
                      )}
                    </td>
                    <td style={{ ...td, whiteSpace: "nowrap" }}>{row.status}</td>
                    {canEdit ? (
                      <td style={{ ...td, whiteSpace: "nowrap" }}>
                        {!isEditing ? (
                          <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
                            <button type="button" style={smallBtn} disabled={busy} onClick={() => setEditing({ key: row.key, text: row.reason || "" })}>
                              Edit reason
                            </button>
                            <button type="button" style={smallBtn} disabled={busy} onClick={() => resolve(row)}>
                              Resolve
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
                  <td colSpan={7} style={{ ...td, textAlign: "center", color: colors.muted, padding: 28 }}>
                    {query.trim()
                      ? "No issue matches your search."
                      : canEdit
                        ? "No issues. Use “Add issue” to flag a project or phase."
                        : "No issues flagged."}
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

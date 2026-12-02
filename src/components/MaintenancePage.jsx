import { useEffect, useMemo, useState } from "react";
import { Search, Plus, Wrench, AlertTriangle, X, Download, Trash2 } from "lucide-react";
import { useTheme } from "../lib/theme";
import { fmtMoney, statusOf } from "../lib/utils";
import { formatShortDate } from "../lib/issues";
import { isActive, maintenanceProjectValue, phasesOfMaintenance } from "../lib/maintenance";
import { listTeamDirectory } from "../lib/auth";
import {
  createMaintenance,
  deleteMaintenance,
  getMaintenanceImportPreview,
  importMaintenance,
  updateMaintenance,
} from "../lib/db";
import MaintenanceImportModal from "./MaintenanceImportModal";

const FILTERS = [
  { key: "active", label: "Active" },
  { key: "unassigned", label: "Unassigned" },
  { key: "ended", label: "Ended" },
  { key: "all", label: "All" },
];

/**
 * Sidebar page: one row per project under maintenance.
 * Admins view; the super admin adds, edits, assigns members, ends, deletes and imports.
 */
export default function MaintenancePage({
  records = [],
  phases = [],
  clientProjects = [],
  canEdit,
  canViewFinancials = true,
  onChanged,
  onOpenClientProject,
}) {
  const { colors, card } = useTheme();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("active");
  const [users, setUsers] = useState([]);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [editing, setEditing] = useState(null); // draft of one record
  const [adding, setAdding] = useState(false);
  const [addDraft, setAddDraft] = useState({ projectText: "", memberIds: [], note: "", remaining: "" });
  const [confirmDeleteId, setConfirmDeleteId] = useState("");
  const [importData, setImportData] = useState(null);
  const [importLoading, setImportLoading] = useState(false);

  useEffect(() => {
    if (!canEdit) return;
    // Active accounts only (staff included); disabled accounts are not offered
    listTeamDirectory({ includeStaff: true })
      .then((list) => setUsers((list || []).slice().sort((a, b) => a.name.localeCompare(b.name))))
      .catch(() => {});
  }, [canEdit]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return records
      .filter((r) => {
        if (filter === "active") return r.status === "active";
        if (filter === "ended") return r.status === "ended";
        if (filter === "unassigned") return r.status === "active" && !(r.members || []).length;
        return true;
      })
      .filter(
        (r) =>
          !q ||
          [r.projectName, r.note, ...(r.members || []).map((m) => m.name)].filter(Boolean).some((v) => String(v).toLowerCase().includes(q))
      )
      .map((r) => {
        const kids = phasesOfMaintenance(r, phases);
        return {
          ...r,
          phaseCount: kids.filter((p) => statusOf(p) !== "cancelled").length,
          deliveredCount: kids.filter((p) => statusOf(p) === "delivered").length,
          value: maintenanceProjectValue(r, phases),
        };
      })
      .sort((a, b) => String(a.projectName).localeCompare(String(b.projectName)));
  }, [records, phases, query, filter]);

  const counts = useMemo(
    () => ({
      active: records.filter((r) => r.status === "active").length,
      unassigned: records.filter((r) => r.status === "active" && !(r.members || []).length).length,
      ended: records.filter((r) => r.status === "ended").length,
      all: records.length,
    }),
    [records]
  );
  const activeValue = useMemo(
    () => records.filter(isActive).reduce((s, r) => s + maintenanceProjectValue(r, phases), 0),
    [records, phases]
  );

  async function run(id, fn, okMsg) {
    setBusyId(id);
    setError("");
    setStatus("");
    try {
      await fn();
      await onChanged?.();
      setStatus(okMsg);
      return true;
    } catch (err) {
      setError(err.message || "Could not update");
      return false;
    } finally {
      setBusyId("");
    }
  }

  async function saveEdit() {
    const d = editing;
    const ok = await run(
      d.id,
      () =>
        updateMaintenance(d.id, {
          projectName: d.projectName,
          clientProjectId: d.clientProjectId,
          startedAt: d.startedAt,
          remaining: d.remaining === "" ? null : Number(d.remaining),
          note: d.note,
        }),
      `Saved “${d.projectName}”`
    );
    if (ok) setEditing(null);
  }

  // Typed or picked: a name matching a dashboard project links to it; any other name is added unlinked
  const addMatch = useMemo(() => {
    const v = addDraft.projectText.trim().toLowerCase();
    return v ? clientProjects.find((c) => String(c.projectName || "").trim().toLowerCase() === v) || null : null;
  }, [addDraft.projectText, clientProjects]);

  async function saveAdd() {
    const name = addMatch ? addMatch.projectName : addDraft.projectText.trim();
    if (!name) {
      setError("Type or pick a project.");
      return;
    }
    const ok = await run(
      "new",
      () =>
        createMaintenance({
          projectName: name,
          clientProjectId: addMatch ? addMatch.id : "",
          memberIds: addDraft.memberIds,
          note: addDraft.note,
          remaining: addDraft.remaining === "" ? null : Number(addDraft.remaining),
        }),
      `Added “${name}” to maintenance`
    );
    if (ok) {
      setAdding(false);
      setAddDraft({ projectText: "", memberIds: [], note: "", remaining: "" });
    }
  }

  async function openImport() {
    setImportLoading(true);
    setError("");
    try {
      setImportData(await getMaintenanceImportPreview());
    } catch (err) {
      setError(err.message);
    } finally {
      setImportLoading(false);
    }
  }

  const memberIdsOf = (r) => (r.members || []).filter((m) => m.userId).map((m) => m.userId);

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
  const chip = {
    display: "inline-flex",
    alignItems: "center",
    gap: 4,
    padding: "2px 8px",
    borderRadius: 9999,
    background: colors.panel2,
    border: `1px solid ${colors.border}`,
    fontSize: 11.5,
    fontWeight: 650,
    whiteSpace: "nowrap",
  };

  const memberPicker = (selected, onPick, id) => (
    <select
      id={id}
      value=""
      onChange={(e) => e.target.value && onPick(e.target.value)}
      style={{ ...inputStyle, padding: "3px 6px", fontSize: 11.5, cursor: "pointer", maxWidth: 150 }}
    >
      <option value="">+ Add member</option>
      {users
        .filter((u) => !selected.includes(u.id))
        .map((u) => (
          <option key={u.id} value={u.id}>
            {u.name}
          </option>
        ))}
    </select>
  );

  return (
    <div style={{ padding: "20px 24px 64px", maxWidth: 1440, margin: "0 auto", width: "100%", boxSizing: "border-box" }}>
      <div style={{ ...card, padding: 20, display: "flex", flexDirection: "column", gap: 14 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <div style={{ width: 38, height: 38, borderRadius: 12, display: "grid", placeItems: "center", background: `${colors.wip}2e`, color: colors.wip }}>
            <Wrench size={18} />
          </div>
          <div style={{ flex: 1, minWidth: 220 }}>
            <div className="disp" style={{ fontSize: 18, fontWeight: 800 }}>
              Maintenance projects <span style={{ color: colors.muted, fontWeight: 700 }}>{counts.active}</span>
            </div>
            <div style={{ fontSize: 12.5, color: colors.muted }}>
              Projects being maintained after delivery, and who maintains them.
              {canViewFinancials ? ` Active project value ${fmtMoney(activeValue)}.` : ""}
              {canEdit ? "" : " View only: the super admin makes changes here."}
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, ...inputStyle, padding: "6px 10px", width: 240, maxWidth: "100%" }}>
            <Search size={14} color={colors.muted} />
            <input
              id="maint-search"
              placeholder="Search project, member, note…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              style={{ background: "none", border: "none", outline: "none", color: colors.text, fontSize: 12.5, width: "100%" }}
            />
          </div>
          {canEdit ? (
            <>
              <button type="button" onClick={openImport} disabled={importLoading} style={{ ...smallBtn, display: "inline-flex", alignItems: "center", gap: 6, padding: "8px 12px", fontSize: 12.5 }}>
                <Download size={14} /> {importLoading ? "Reading sheet…" : "Import from sheet"}
              </button>
              <button type="button" onClick={() => setAdding((v) => !v)} style={{ ...primaryBtn, display: "inline-flex", alignItems: "center", gap: 6, padding: "8px 14px", fontSize: 12.5 }}>
                {adding ? <X size={14} /> : <Plus size={14} />} {adding ? "Cancel" : "Add project"}
              </button>
            </>
          ) : null}
        </div>

        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => setFilter(f.key)}
              style={{
                ...smallBtn,
                padding: "5px 12px",
                borderColor: filter === f.key ? colors.accent : colors.border,
                background: filter === f.key ? colors.accent : colors.panel2,
                color: filter === f.key ? colors.onAccent : colors.text,
              }}
            >
              {f.label} {counts[f.key]}
            </button>
          ))}
        </div>

        {adding && canEdit ? (
          <div style={{ border: `1px solid ${colors.border}`, borderRadius: 12, padding: 12, display: "flex", flexDirection: "column", gap: 8, background: colors.panel2 }}>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <div style={{ flex: "2 1 240px", display: "flex", flexDirection: "column", gap: 3, minWidth: 0 }}>
                <input
                  id="maint-add-project"
                  autoFocus
                  list="maint-project-options"
                  value={addDraft.projectText}
                  placeholder="Type a project name or pick one"
                  onChange={(e) => setAddDraft({ ...addDraft, projectText: e.target.value })}
                  style={{ ...inputStyle, background: colors.panel }}
                />
                <datalist id="maint-project-options">
                  {clientProjects
                    .slice()
                    .sort((a, b) => String(a.projectName).localeCompare(String(b.projectName)))
                    .map((cp) => (
                      <option key={cp.id} value={cp.projectName} />
                    ))}
                </datalist>
                {addDraft.projectText.trim() ? (
                  <span style={{ fontSize: 11.5, color: addMatch ? colors.delivered : colors.muted }}>
                    {addMatch ? "Linked to this dashboard project." : "Not in the dashboard: it will be added as not linked. You can link it later with Edit."}
                  </span>
                ) : null}
              </div>
              <input
                id="maint-add-remaining"
                type="number"
                min="0"
                value={addDraft.remaining}
                placeholder="Remaining $ (optional)"
                onChange={(e) => setAddDraft({ ...addDraft, remaining: e.target.value })}
                style={{ ...inputStyle, flex: "1 1 150px", background: colors.panel }}
              />
            </div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
              {addDraft.memberIds.map((id) => (
                <span key={id} style={chip}>
                  {users.find((u) => u.id === id)?.name || id}
                  <button type="button" aria-label="Remove" onClick={() => setAddDraft({ ...addDraft, memberIds: addDraft.memberIds.filter((x) => x !== id) })} style={{ background: "none", border: "none", color: colors.muted, cursor: "pointer", padding: 0, display: "flex" }}>
                    <X size={11} />
                  </button>
                </span>
              ))}
              {memberPicker(addDraft.memberIds, (id) => setAddDraft({ ...addDraft, memberIds: [...addDraft.memberIds, id] }), "maint-add-member")}
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <input
                id="maint-add-note"
                value={addDraft.note}
                placeholder="Note (optional)"
                onChange={(e) => setAddDraft({ ...addDraft, note: e.target.value })}
                style={{ ...inputStyle, flex: "1 1 260px", background: colors.panel }}
              />
              <button type="button" onClick={saveAdd} disabled={busyId === "new"} style={{ ...primaryBtn, padding: "7px 14px", fontSize: 12.5 }}>
                {busyId === "new" ? "Saving…" : "Add to maintenance"}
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
          <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 900 }}>
            <thead>
              <tr>
                <th style={th}>Project</th>
                <th style={th}>Maintained by</th>
                <th style={th}>Since</th>
                <th style={th}>Phases</th>
                {canViewFinancials ? <th style={th}>Project value</th> : null}
                {canViewFinancials ? <th style={th}>Remaining</th> : null}
                <th style={th}>Note</th>
                {canEdit ? <th style={th} /> : null}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const busy = busyId === r.id;
                const isEditing = editing?.id === r.id;
                const linked = r.clientProjectId && clientProjects.some((c) => c.id === r.clientProjectId);
                return (
                  <tr key={r.id} style={{ opacity: busy ? 0.6 : r.status === "ended" ? 0.7 : 1 }}>
                    <td style={{ ...td, minWidth: 170 }}>
                      {linked && onOpenClientProject ? (
                        <button
                          type="button"
                          onClick={() => onOpenClientProject(r.clientProjectId)}
                          style={{ background: "none", border: "none", padding: 0, color: colors.text, fontWeight: 700, fontSize: 13, cursor: "pointer", textAlign: "left" }}
                          onMouseEnter={(e) => (e.currentTarget.style.textDecoration = "underline")}
                          onMouseLeave={(e) => (e.currentTarget.style.textDecoration = "none")}
                        >
                          {r.projectName}
                        </button>
                      ) : (
                        <span style={{ fontWeight: 700 }}>{r.projectName}</span>
                      )}
                      <div style={{ fontSize: 11, color: colors.muted, display: "flex", gap: 6, flexWrap: "wrap" }}>
                        {r.status === "ended" ? <span>Ended {formatShortDate(r.endedAt)}</span> : null}
                        {!linked ? <span title="No matching project in the dashboard yet">Not linked</span> : null}
                        {r.source === "sheet" ? <span>From sheet</span> : null}
                      </div>
                    </td>
                    <td style={{ ...td, minWidth: 200 }}>
                      <div style={{ display: "flex", gap: 5, flexWrap: "wrap", alignItems: "center" }}>
                        {(r.members || []).map((m) => (
                          <span key={m.userId || m.name} style={{ ...chip, borderStyle: m.userId ? "solid" : "dashed" }} title={m.userId ? "" : "Not linked to a user account"}>
                            {m.name}
                            {canEdit ? (
                              <button
                                type="button"
                                aria-label={`Remove ${m.name}`}
                                disabled={busy}
                                onClick={() =>
                                  run(
                                    r.id,
                                    () => updateMaintenance(r.id, { members: (r.members || []).filter((x) => x !== m) }),
                                    `Removed ${m.name}`
                                  )
                                }
                                style={{ background: "none", border: "none", color: colors.muted, cursor: "pointer", padding: 0, display: "flex" }}
                              >
                                <X size={11} />
                              </button>
                            ) : null}
                          </span>
                        ))}
                        {!(r.members || []).length ? <span style={{ fontSize: 12, color: colors.muted }}>Nobody yet</span> : null}
                        {canEdit
                          ? memberPicker(
                              memberIdsOf(r),
                              (uid) => {
                                const u = users.find((x) => x.id === uid);
                                return run(
                                  r.id,
                                  () => updateMaintenance(r.id, { members: [...(r.members || []), { userId: uid, name: u?.name || "" }] }),
                                  `Added ${u?.name || "member"}`
                                );
                              },
                              `maint-member-${r.id}`
                            )
                          : null}
                      </div>
                    </td>
                    <td style={{ ...td, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
                      {isEditing ? (
                        <input id="maint-edit-since" type="date" value={editing.startedAt || ""} onChange={(e) => setEditing({ ...editing, startedAt: e.target.value })} style={{ ...inputStyle, width: 140 }} />
                      ) : (
                        formatShortDate(r.startedAt) || "—"
                      )}
                    </td>
                    <td style={{ ...td, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
                      {r.phaseCount ? `${r.deliveredCount}/${r.phaseCount} delivered` : "—"}
                    </td>
                    {canViewFinancials ? (
                      <td style={{ ...td, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>{r.value ? fmtMoney(r.value) : "—"}</td>
                    ) : null}
                    {canViewFinancials ? (
                      <td style={{ ...td, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
                        {isEditing ? (
                          <input id="maint-edit-remaining" type="number" min="0" value={editing.remaining} onChange={(e) => setEditing({ ...editing, remaining: e.target.value })} style={{ ...inputStyle, width: 110 }} />
                        ) : r.remaining != null ? (
                          <span style={{ color: colors.late, fontWeight: 700 }}>{fmtMoney(r.remaining)}</span>
                        ) : (
                          "—"
                        )}
                      </td>
                    ) : null}
                    <td style={{ ...td, minWidth: 220 }}>
                      {isEditing ? (
                        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                          <textarea id="maint-edit-note" value={editing.note} rows={2} onChange={(e) => setEditing({ ...editing, note: e.target.value })} style={{ ...inputStyle, resize: "vertical", fontFamily: "inherit" }} />
                          <select id="maint-edit-link" value={editing.clientProjectId || ""} onChange={(e) => setEditing({ ...editing, clientProjectId: e.target.value })} style={{ ...inputStyle, cursor: "pointer" }}>
                            <option value="">Not linked to a project</option>
                            {clientProjects
                              .slice()
                              .sort((a, b) => String(a.projectName).localeCompare(String(b.projectName)))
                              .map((cp) => (
                                <option key={cp.id} value={cp.id}>
                                  Linked: {cp.projectName}
                                </option>
                              ))}
                          </select>
                          <div style={{ display: "flex", gap: 6 }}>
                            <button type="button" style={primaryBtn} onClick={saveEdit} disabled={busy}>
                              Save
                            </button>
                            <button type="button" style={smallBtn} onClick={() => setEditing(null)}>
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <span style={{ color: r.note ? colors.text : colors.muted, whiteSpace: "pre-wrap" }}>{r.note || "No note"}</span>
                      )}
                    </td>
                    {canEdit ? (
                      <td style={{ ...td, whiteSpace: "nowrap" }}>
                        {!isEditing ? (
                          confirmDeleteId === r.id ? (
                            <div style={{ display: "flex", gap: 6, alignItems: "center", justifyContent: "flex-end" }}>
                              <span style={{ fontSize: 11.5, color: colors.muted }}>Delete?</span>
                              <button
                                type="button"
                                style={{ ...smallBtn, color: colors.late, borderColor: `${colors.late}66` }}
                                onClick={() => {
                                  setConfirmDeleteId("");
                                  run(r.id, () => deleteMaintenance(r.id), `Deleted “${r.projectName}”`);
                                }}
                              >
                                Delete
                              </button>
                              <button type="button" style={smallBtn} onClick={() => setConfirmDeleteId("")}>
                                Keep
                              </button>
                            </div>
                          ) : (
                            <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
                              <button
                                type="button"
                                style={smallBtn}
                                disabled={busy}
                                onClick={() =>
                                  setEditing({
                                    id: r.id,
                                    projectName: r.projectName,
                                    clientProjectId: r.clientProjectId || "",
                                    startedAt: r.startedAt || "",
                                    remaining: r.remaining ?? "",
                                    note: r.note || "",
                                  })
                                }
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                style={smallBtn}
                                disabled={busy}
                                onClick={() =>
                                  run(
                                    r.id,
                                    () => updateMaintenance(r.id, { status: r.status === "active" ? "ended" : "active" }),
                                    r.status === "active" ? `Ended maintenance on “${r.projectName}”` : `Reopened “${r.projectName}”`
                                  )
                                }
                              >
                                {r.status === "active" ? "End" : "Reopen"}
                              </button>
                              <button type="button" aria-label="Delete" title="Delete" style={{ ...smallBtn, padding: "4px 7px" }} onClick={() => setConfirmDeleteId(r.id)}>
                                <Trash2 size={12} />
                              </button>
                            </div>
                          )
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
                      ? "No project matches your search."
                      : records.length
                        ? "Nothing in this filter."
                        : canEdit
                          ? "No maintenance projects yet. Use “Import from sheet” or “Add project”."
                          : "No maintenance projects yet."}
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </div>

      {importData ? (
        <MaintenanceImportModal
          data={importData}
          onClose={() => setImportData(null)}
          onImport={async (payload) => {
            const result = await importMaintenance(payload);
            await onChanged?.();
            setImportData(null);
            setFilter("active");
            setStatus(`Imported: ${result.created} new, ${result.updated} updated`);
          }}
        />
      ) : null}
    </div>
  );
}

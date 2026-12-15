import { Fragment, useEffect, useMemo, useState } from "react";
import { Search, Users, ChevronDown, ChevronRight, ArrowDown, ArrowUp } from "lucide-react";
import { useTheme } from "../lib/theme";
import { listUsers } from "../lib/auth";
import { roleLabel } from "../lib/roles";
import { STACK_COLOR } from "../lib/constants";
import { buildTeamWorkload } from "../lib/teamWorkload";

const COLUMNS = [
  { key: "name", label: "User" },
  { key: "current", label: "Running phases" },
  { key: "maintenance", label: "Maintenance projects" },
  { key: "total", label: "Total" },
];

/**
 * Admin page opened from the dashboard's Active users card: one row per user with
 * how many phases they are on that are still running, and how many active
 * maintenance projects they look after. Current state, not tied to the selected month.
 */
export default function TeamWorkloadPage({ phases = [], maintenance = [], clientProjects = [], onOpenPhase, onOpenClientProject }) {
  const { colors, card } = useTheme();
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [showInactive, setShowInactive] = useState(false);
  const [sort, setSort] = useState({ key: "total", dir: "desc" });
  const [openId, setOpenId] = useState("");

  useEffect(() => {
    let cancelled = false;
    listUsers()
      .then((list) => !cancelled && setUsers(list || []))
      .catch(() => {})
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, []);

  const workload = useMemo(() => buildTeamWorkload(users, phases, maintenance), [users, phases, maintenance]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const value = (r) =>
      sort.key === "name"
        ? String(r.user.name || "").toLowerCase()
        : sort.key === "current"
          ? r.currentPhases.length
          : sort.key === "maintenance"
            ? r.maintenanceProjects.length
            : r.currentPhases.length + r.maintenanceProjects.length;
    return workload
      .filter((r) => showInactive || r.user.active !== false)
      .filter((r) => !q || [r.user.name, r.user.email].filter(Boolean).some((v) => String(v).toLowerCase().includes(q)))
      .sort((a, b) => {
        const va = value(a);
        const vb = value(b);
        const cmp = typeof va === "string" ? va.localeCompare(vb) : va - vb;
        if (cmp) return sort.dir === "asc" ? cmp : -cmp;
        return String(a.user.name || "").localeCompare(String(b.user.name || ""));
      });
  }, [workload, query, showInactive, sort]);

  const shown = workload.filter((r) => showInactive || r.user.active !== false);
  const totalRunning = new Set(shown.flatMap((r) => r.currentPhases.map((p) => p.id))).size;
  const totalMaint = new Set(shown.flatMap((r) => r.maintenanceProjects.map((m) => m.id))).size;
  const idle = shown.filter((r) => !r.currentPhases.length && !r.maintenanceProjects.length).length;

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
  const td = { padding: "10px 12px", borderBottom: `1px solid ${colors.border}`, fontSize: 13, verticalAlign: "middle" };
  const smallBtn = {
    border: `1px solid ${colors.border}`,
    background: colors.panel2,
    color: colors.text,
    borderRadius: 8,
    padding: "5px 12px",
    fontSize: 11.5,
    fontWeight: 700,
    cursor: "pointer",
    whiteSpace: "nowrap",
  };
  const countBadge = (n, color) => (
    <span
      style={{
        display: "inline-block",
        minWidth: 28,
        textAlign: "center",
        padding: "2px 9px",
        borderRadius: 9999,
        fontWeight: 800,
        fontSize: 12.5,
        fontVariantNumeric: "tabular-nums",
        background: n ? `${color}22` : colors.panel2,
        color: n ? color : colors.muted,
        border: `1px solid ${n ? `${color}55` : colors.border}`,
      }}
    >
      {n}
    </span>
  );
  const linkBtn = {
    background: "none",
    border: "none",
    padding: 0,
    color: colors.text,
    fontWeight: 700,
    fontSize: 12.5,
    cursor: "pointer",
    textAlign: "left",
  };
  const underline = {
    onMouseEnter: (e) => (e.currentTarget.style.textDecoration = "underline"),
    onMouseLeave: (e) => (e.currentTarget.style.textDecoration = "none"),
  };

  const toggleSort = (key) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: key === "name" ? "asc" : "desc" }));

  return (
    <div style={{ padding: "20px 24px 64px", maxWidth: 1440, margin: "0 auto", width: "100%", boxSizing: "border-box" }}>
      <div style={{ ...card, padding: 20, display: "flex", flexDirection: "column", gap: 14 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <div style={{ width: 38, height: 38, borderRadius: 12, display: "grid", placeItems: "center", background: `${colors.accent}1a`, color: colors.text }}>
            <Users size={18} />
          </div>
          <div style={{ flex: 1, minWidth: 220 }}>
            <div className="disp" style={{ fontSize: 18, fontWeight: 800 }}>
              Team workload <span style={{ color: colors.muted, fontWeight: 700 }}>{shown.length}</span>
            </div>
            <div style={{ fontSize: 12.5, color: colors.muted }}>
              Running phases (not delivered or cancelled) and active maintenance projects per user. {totalRunning} running phase
              {totalRunning === 1 ? "" : "s"} and {totalMaint} maintenance project{totalMaint === 1 ? "" : "s"} have someone assigned
              {idle ? `; ${idle} user${idle === 1 ? " has" : "s have"} nothing assigned` : ""}.
            </div>
          </div>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              background: colors.panel2,
              border: `1px solid ${colors.border}`,
              borderRadius: 8,
              padding: "6px 10px",
              width: 240,
              maxWidth: "100%",
              boxSizing: "border-box",
            }}
          >
            <Search size={14} color={colors.muted} />
            <input
              id="team-workload-search"
              placeholder="Search user…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              style={{ background: "none", border: "none", outline: "none", color: colors.text, fontSize: 12.5, width: "100%" }}
            />
          </div>
          <button
            type="button"
            onClick={() => setShowInactive((v) => !v)}
            style={{
              ...smallBtn,
              padding: "8px 12px",
              fontSize: 12.5,
              borderColor: showInactive ? colors.accent : colors.border,
              background: showInactive ? colors.accent : colors.panel2,
              color: showInactive ? colors.onAccent : colors.text,
            }}
          >
            Show inactive users
          </button>
        </div>

        <div style={{ overflowX: "auto", border: `1px solid ${colors.border}`, borderRadius: 12 }}>
          <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 640 }}>
            <thead>
              <tr>
                {COLUMNS.map((c) => (
                  <th key={c.key} style={th}>
                    <button
                      type="button"
                      onClick={() => toggleSort(c.key)}
                      style={{ background: "none", border: "none", padding: 0, font: "inherit", color: "inherit", cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 4, textTransform: "inherit", letterSpacing: "inherit" }}
                    >
                      {c.label}
                      {sort.key === c.key ? sort.dir === "asc" ? <ArrowUp size={11} /> : <ArrowDown size={11} /> : null}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const id = String(r.user.id);
                const open = openId === id;
                const nCur = r.currentPhases.length;
                const nMaint = r.maintenanceProjects.length;
                const canOpen = nCur + nMaint > 0;
                return (
                  <Fragment key={id}>
                    <tr
                      onClick={canOpen ? () => setOpenId(open ? "" : id) : undefined}
                      style={{ cursor: canOpen ? "pointer" : "default", opacity: r.user.active === false ? 0.6 : 1, background: open ? colors.panel2 : "transparent" }}
                    >
                      <td style={{ ...td, minWidth: 220 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          <span style={{ width: 14, color: colors.muted, display: "flex" }}>
                            {canOpen ? open ? <ChevronDown size={14} /> : <ChevronRight size={14} /> : null}
                          </span>
                          <div>
                            <div style={{ fontWeight: 700 }}>{r.user.name || r.user.email}</div>
                            <div style={{ fontSize: 11, color: colors.muted, display: "flex", gap: 6 }}>
                              <span>{roleLabel(r.user.role)}</span>
                              {r.user.active === false ? <span>Inactive</span> : null}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td style={td}>{countBadge(nCur, colors.wip)}</td>
                      <td style={td}>{countBadge(nMaint, colors.accent)}</td>
                      <td style={{ ...td, fontWeight: 800, fontVariantNumeric: "tabular-nums" }}>{nCur + nMaint}</td>
                    </tr>
                    {open ? (
                      <tr>
                        <td colSpan={COLUMNS.length} style={{ ...td, background: colors.panel2, padding: "12px 16px 14px 40px" }}>
                          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 18 }}>
                            <div>
                              <div style={{ ...th, border: "none", padding: "0 0 6px" }}>Running phases ({nCur})</div>
                              {nCur ? (
                                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                                  {r.currentPhases.map((p) => (
                                    <div key={p.id} style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                                      {onOpenPhase ? (
                                        <button type="button" onClick={() => onOpenPhase(p.id)} style={linkBtn} {...underline}>
                                          {p.projectName || "Untitled"}
                                        </button>
                                      ) : (
                                        <span style={{ fontWeight: 700, fontSize: 12.5 }}>{p.projectName || "Untitled"}</span>
                                      )}
                                      <span style={{ fontSize: 11, color: colors.muted, padding: "1px 6px", borderRadius: 6, background: colors.panel, border: `1px solid ${colors.border}` }}>
                                        {p.phase || "Main Phase"}
                                      </span>
                                      {p.stack ? (
                                        <span style={{ fontSize: 11.5, fontWeight: 650, display: "inline-flex", alignItems: "center", gap: 4 }}>
                                          <span style={{ width: 6, height: 6, borderRadius: "50%", background: STACK_COLOR[p.stack] || colors.muted }} />
                                          {p.stack}
                                        </span>
                                      ) : null}
                                    </div>
                                  ))}
                                </div>
                              ) : (
                                <div style={{ fontSize: 12, color: colors.muted }}>None</div>
                              )}
                            </div>
                            <div>
                              <div style={{ ...th, border: "none", padding: "0 0 6px" }}>Maintenance projects ({nMaint})</div>
                              {nMaint ? (
                                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                                  {r.maintenanceProjects.map((m) =>
                                    m.clientProjectId && onOpenClientProject && clientProjects.some((c) => c.id === m.clientProjectId) ? (
                                      <button key={m.id} type="button" onClick={() => onOpenClientProject(m.clientProjectId)} style={linkBtn} {...underline}>
                                        {m.projectName}
                                      </button>
                                    ) : (
                                      <span key={m.id} style={{ fontWeight: 700, fontSize: 12.5 }}>
                                        {m.projectName}
                                      </span>
                                    )
                                  )}
                                </div>
                              ) : (
                                <div style={{ fontSize: 12, color: colors.muted }}>None</div>
                              )}
                            </div>
                          </div>
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
              {!rows.length ? (
                <tr>
                  <td colSpan={COLUMNS.length} style={{ ...td, textAlign: "center", color: colors.muted, padding: 24 }}>
                    {loading ? "Loading users…" : "No users match."}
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

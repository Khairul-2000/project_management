import { useEffect, useState } from "react";
import { Users, Wrench, AlertTriangle } from "lucide-react";
import { listTeamDirectory } from "../lib/auth";
import { MONTHS } from "../lib/constants";
import { useTheme } from "../lib/theme";
import { fmtMoney } from "../lib/utils";
import { isIssue } from "../lib/issues";
import { isActive, maintenanceProjectValue } from "../lib/maintenance";

function periodLabel(month, year) {
  const m = month !== "All" ? MONTHS[Number(month) - 1] : "";
  const y = year !== "All" ? String(year) : "";
  if (m && y) return `${m} ${y}`;
  if (m) return `${m}, all years`;
  if (y) return y;
  return "All time";
}

const nameKey = (v) => String(v || "").trim().toLowerCase();

/**
 * Distinct people on the given phases. A member counts when the phase is in their
 * assigned list (covers client-project teams) or they are on the phase's team.
 */
function countPeople(phases, members) {
  const seen = new Set();
  const phaseIds = new Set(phases.map((p) => String(p.id)));
  const byName = new Map();
  for (const u of members) {
    if ((u.assignedProjectIds || []).some((id) => phaseIds.has(String(id)))) seen.add(`id:${u.id}`);
    if (u.name) byName.set(nameKey(u.name), u.id);
  }
  for (const p of phases) {
    for (const m of p.teamMembers || []) {
      const uid = m?.userId || byName.get(nameKey(m?.name));
      const key = uid ? `id:${uid}` : m?.name ? `name:${nameKey(m.name)}` : "";
      if (key) seen.add(key);
    }
  }
  return seen.size;
}

/**
 * Dashboard section. Team members follow the selected month / year; maintenance projects
 * (count + total project value) and issue phases (count + value) are always the current totals.
 */
export default function TeamSupportStrip({
  phases = [],
  allPhases = [],
  maintenance = [],
  standaloneIssues = [],
  selectedMonth = "All",
  selectedYear = "All",
  canViewFinancials = true,
  onOpenMaintenance,
  onOpenIssues,
}) {
  const { colors, card } = useTheme();
  const [members, setMembers] = useState([]);
  useEffect(() => {
    let cancelled = false;
    listTeamDirectory()
      .then((list) => !cancelled && setMembers(list || []))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  // Maintenance and issues are current state, not tied to the selected month:
  // a maintenance project counts until it is ended, an issue until it is resolved.
  const maint = maintenance.filter(isActive);
  const maintValue = maint.reduce((sum, r) => sum + maintenanceProjectValue(r, allPhases), 0);
  const maintPeople = new Set(maint.flatMap((r) => (r.members || []).map((m) => m.userId || `name:${String(m.name).toLowerCase()}`))).size;
  const issues = allPhases.filter(isIssue);
  const sum = (list) => list.reduce((s, p) => s + Number(p.price || 0), 0);
  const people = countPeople(phases, members);

  const items = [
    {
      label: "Team members",
      scope: periodLabel(selectedMonth, selectedYear),
      value: people,
      sub: `${members.length ? `of ${members.length} active · ` : ""}${phases.length} phase${phases.length === 1 ? "" : "s"}`,
      color: colors.text,
      Icon: Users,
      tint: `${colors.accent}1a`,
    },
    {
      label: "Maintenance",
      scope: "Current",
      value: maint.length,
      sub: canViewFinancials
        ? `${fmtMoney(maintValue)} project value · ${maintPeople} member${maintPeople === 1 ? "" : "s"}`
        : `${maintPeople} member${maintPeople === 1 ? "" : "s"} on maintenance`,
      color: colors.text,
      Icon: Wrench,
      tint: `${colors.wip}33`,
      iconColor: colors.wip,
      onClick: onOpenMaintenance,
    },
    {
      label: "Issues",
      scope: "Current",
      // Phase issues carry a value; typed (standalone) issues only count
      value: issues.length + standaloneIssues.length,
      sub: canViewFinancials
        ? `${fmtMoney(sum(issues))} at risk`
        : `${issues.length + standaloneIssues.length} flagged`,
      color: issues.length + standaloneIssues.length ? colors.late : colors.text,
      Icon: AlertTriangle,
      tint: `${colors.late}22`,
      iconColor: colors.late,
      onClick: onOpenIssues,
    },
  ];

  return (
    <div style={{ marginBottom: 16 }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 8, margin: "0 2px 8px" }}>
        <div style={{ fontSize: 13, fontWeight: 800 }}>Team &amp; support</div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 12 }}>
        {items.map((k) => {
          const Tag = k.onClick ? "button" : "div";
          return (
            <Tag
              key={k.label}
              type={k.onClick ? "button" : undefined}
              onClick={k.onClick}
              title={k.onClick ? `Open the ${k.label} page` : undefined}
              style={{
                ...card,
                padding: "16px 18px",
                borderRadius: 22,
                textAlign: "left",
                color: colors.text,
                font: "inherit",
                cursor: k.onClick ? "pointer" : "default",
                width: "100%",
                minWidth: 0,
                boxSizing: "border-box",
                display: "block",
              }}
            >
              <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10 }}>
                <div style={{ color: colors.muted, fontSize: 12, fontWeight: 650 }}>
                  {k.label}
                  <span style={{ marginLeft: 6, fontSize: 10.5, fontWeight: 700, padding: "1px 6px", borderRadius: 9999, background: colors.panel2, border: `1px solid ${colors.border}` }}>
                    {k.scope}
                  </span>
                </div>
                <div
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: "50%",
                    background: k.tint,
                    color: k.iconColor || k.color,
                    display: "grid",
                    placeItems: "center",
                  }}
                >
                  <k.Icon size={15} strokeWidth={2.25} />
                </div>
              </div>
              <div className="disp" style={{ fontSize: 26, fontWeight: 700, color: k.color, marginTop: 8, letterSpacing: -0.6 }}>
                {k.value}
              </div>
              <div style={{ fontSize: 12, color: colors.muted, marginTop: 3, fontWeight: 500 }}>{k.sub}</div>
            </Tag>
          );
        })}
      </div>
    </div>
  );
}

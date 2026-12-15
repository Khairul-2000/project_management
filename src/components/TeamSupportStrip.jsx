import { useEffect, useState } from "react";
import { Users, Wrench, AlertTriangle } from "lucide-react";
import { listUsers } from "../lib/auth";
import { useTheme } from "../lib/theme";
import { fmtMoney } from "../lib/utils";
import { isIssue } from "../lib/issues";
import { isActive, maintenanceProjectValue } from "../lib/maintenance";

/**
 * Dashboard section with current totals (not tied to the selected month):
 * active user accounts out of all accounts, maintenance projects (count + total project value)
 * and issues (count + value at risk).
 */
export default function TeamSupportStrip({
  allPhases = [],
  maintenance = [],
  standaloneIssues = [],
  canViewFinancials = true,
  onOpenUsers,
  onOpenMaintenance,
  onOpenIssues,
}) {
  const { colors, card } = useTheme();
  const [users, setUsers] = useState([]);
  useEffect(() => {
    let cancelled = false;
    listUsers()
      .then((list) => !cancelled && setUsers(list || []))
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
  const activeUsers = users.filter((u) => u.active !== false).length;

  const items = [
    {
      label: "Active users",
      scope: "Current",
      value: activeUsers,
      sub: users.length ? `of ${users.length} total users` : "",
      color: colors.text,
      Icon: Users,
      tint: `${colors.accent}1a`,
      onClick: onOpenUsers,
      clickTitle: "Open team workload",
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
              title={k.onClick ? k.clickTitle || `Open the ${k.label} page` : undefined}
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

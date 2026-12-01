import { useMemo, useState } from "react";
import { Shield, Search } from "lucide-react";
import { useTheme } from "../lib/theme";
import { patchUser } from "../lib/auth";
import { roleLabel, roleBadgeColor, isMemberRole } from "../lib/roles";
import { isMaintenance, phaseTypeOf } from "../lib/phaseTypes";
import { statusOf } from "../lib/utils";
import { IssueBadge, PhaseTypeSwitch, TypePill } from "./PhaseTypeControls";

const STATUS_LABEL = { wip: "WIP", delivered: "Delivered", cancelled: "Cancelled" };
const STATUS_ORDER = { wip: 0, delivered: 1, cancelled: 2 };

/** Member's own phases with a Running / Maintenance switch on each. */
function MyPhases({ currentUser, projects, onClassify, onOpenPhase }) {
  const { colors, card } = useTheme();
  const [filter, setFilter] = useState("all");
  const [query, setQuery] = useState("");

  const mine = useMemo(() => {
    const ids = new Set((currentUser?.assignedProjectIds || []).map(String));
    return (projects || [])
      .filter((p) => ids.has(String(p.id)))
      .sort(
        (a, b) =>
          (STATUS_ORDER[statusOf(a)] ?? 9) - (STATUS_ORDER[statusOf(b)] ?? 9) ||
          String(a.projectName || "").localeCompare(String(b.projectName || ""))
      );
  }, [projects, currentUser]);

  const maintCount = mine.filter(isMaintenance).length;
  const shown = mine.filter((p) => {
    if (filter !== "all" && phaseTypeOf(p) !== filter) return false;
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return [p.projectName, p.phase, p.orderId].filter(Boolean).some((v) => String(v).toLowerCase().includes(q));
  });

  const chip = (key, label) => (
    <button
      key={key}
      type="button"
      onClick={() => setFilter(key)}
      style={{
        padding: "5px 12px",
        borderRadius: 8,
        border: `1px solid ${filter === key ? colors.accent : colors.border}`,
        background: filter === key ? colors.accent : colors.panel2,
        color: filter === key ? colors.onAccent : colors.text,
        fontSize: 12,
        fontWeight: 700,
        cursor: "pointer",
      }}
    >
      {label}
    </button>
  );

  return (
    <div style={{ ...card, padding: "20px 22px", marginBottom: 16 }}>
      <h2 className="disp" style={{ margin: "0 0 4px", fontSize: 19, fontWeight: 800 }}>
        My phases
      </h2>
      <div style={{ color: colors.muted, fontSize: 12.5, marginBottom: 14 }}>
        Mark a phase as <b>Maintenance</b> when you are doing support work on it after delivery. Admins see it on the
        Maintenance page.
      </div>

      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", marginBottom: 12 }}>
        {chip("all", `All ${mine.length}`)}
        {chip("running", `Running ${mine.length - maintCount}`)}
        {chip("maintenance", `Maintenance ${maintCount}`)}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            marginLeft: "auto",
            background: colors.panel2,
            border: `1px solid ${colors.border}`,
            borderRadius: 8,
            padding: "5px 9px",
            flex: "1 1 160px",
            maxWidth: 240,
          }}
        >
          <Search size={13} color={colors.muted} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search…"
            style={{ background: "none", border: "none", outline: "none", color: colors.text, fontSize: 12.5, width: "100%" }}
          />
        </div>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {shown.map((p) => (
          <div
            key={p.id}
            style={{
              border: `1px solid ${colors.border}`,
              borderRadius: 12,
              padding: "10px 12px",
              display: "flex",
              flexWrap: "wrap",
              gap: 10,
              alignItems: "flex-start",
              background: colors.panel2,
            }}
          >
            <div style={{ flex: "1 1 200px", minWidth: 0 }}>
              <button
                type="button"
                onClick={() => onOpenPhase?.(p.id)}
                style={{ background: "none", border: "none", padding: 0, color: colors.text, fontWeight: 700, fontSize: 13.5, cursor: "pointer", textAlign: "left" }}
              >
                {p.projectName || "Untitled"}
              </button>
              <div style={{ fontSize: 12, color: colors.muted, display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", marginTop: 2 }}>
                <span>{p.phase || "Phase"}</span>
                <span>·</span>
                <span>{STATUS_LABEL[statusOf(p)] || "WIP"}</span>
                <IssueBadge issue={p.issue} compact />
              </div>
              {isMaintenance(p) && p.maintenance?.note ? (
                <div style={{ fontSize: 12, color: colors.text, marginTop: 4 }}>{p.maintenance.note}</div>
              ) : null}
            </div>
            {onClassify ? (
              <PhaseTypeSwitch phase={p} canEdit size="sm" onChange={(payload) => onClassify(p.id, payload)} />
            ) : (
              <TypePill type={phaseTypeOf(p)} />
            )}
          </div>
        ))}
        {!shown.length ? (
          <div style={{ fontSize: 13, color: colors.muted, padding: "10px 2px" }}>
            {mine.length ? "No phase matches." : "No phases are assigned to you yet."}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export default function UserProfile({ currentUser, onUpdateUser, projects = [], onClassify = null, onOpenPhase = null }) {
  const { colors, card } = useTheme();
  const roleColor = roleBadgeColor(currentUser?.role, colors);
  const [githubUsername, setGithubUsername] = useState(currentUser?.githubUsername || "");
  const [gitlabUsername, setGitlabUsername] = useState(currentUser?.gitlabUsername || "");
  const [password, setPassword] = useState("");
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function handleSave(e) {
    e.preventDefault();
    setSaving(true);
    setStatus("");
    setError("");

    const payload = {};
    if (githubUsername !== currentUser?.githubUsername) payload.githubUsername = githubUsername;
    if (gitlabUsername !== currentUser?.gitlabUsername) payload.gitlabUsername = gitlabUsername;
    if (password) payload.password = password;

    if (Object.keys(payload).length === 0) {
      setSaving(false);
      setStatus("No changes made.");
      return;
    }

    try {
      const updatedUser = await patchUser(currentUser.id, payload);
      setStatus("Profile updated successfully!");
      if (password) setPassword("");
      if (onUpdateUser) onUpdateUser(updatedUser);
    } catch (err) {
      setError(err.message || "Failed to update profile");
    } finally {
      setSaving(false);
    }
  }

  const field = {
    width: "100%",
    boxSizing: "border-box",
    background: colors.panel2,
    border: `1px solid ${colors.border}`,
    borderRadius: 10,
    padding: "9px 11px",
    color: colors.text,
    fontSize: 13,
    marginBottom: 12,
  };

  return (
    <div style={{ padding: "20px 16px 48px", maxWidth: isMemberRole(currentUser) ? 760 : 600, margin: "0 auto", width: "100%", boxSizing: "border-box" }}>
      {isMemberRole(currentUser) ? (
        <MyPhases currentUser={currentUser} projects={projects} onClassify={onClassify} onOpenPhase={onOpenPhase} />
      ) : null}
      <div style={{ ...card, padding: "20px 22px", marginBottom: 16 }}>
        <h1 className="disp" style={{ margin: "0 0 6px", fontSize: 24, fontWeight: 800 }}>
          My Profile
        </h1>
        <div style={{ color: colors.muted, fontSize: 13, marginBottom: 20 }}>
          Update your personal details, GitHub/GitLab usernames, and password.
        </div>

        <form onSubmit={handleSave}>
          <label style={{ display: "block", fontSize: 13, fontWeight: 700, marginBottom: 4 }}>Role & Permissions</label>
          <div
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 8,
              padding: "7px 12px",
              borderRadius: 8,
              background: `${roleColor}18`,
              border: `1px solid ${roleColor}44`,
              color: roleColor,
              fontWeight: 700,
              fontSize: 13,
              marginBottom: 8,
            }}
          >
            <Shield size={15} />
            <span>{roleLabel(currentUser?.role)}</span>
          </div>
          <div style={{ fontSize: 11.5, color: colors.muted, marginBottom: 16 }}>
            {currentUser?.role === "super_admin"
              ? "Super Admin has full unrestricted access across projects, financial data, and system settings."
              : currentUser?.role === "admin"
                ? "Admin / Team Lead can manage projects, assign members, and view financial data."
                : "Team Member can update task checklists, commit links, and progress on assigned projects."}
          </div>

          <label style={{ display: "block", fontSize: 13, fontWeight: 700, marginBottom: 4 }}>Name</label>
          <input value={currentUser?.name || ""} disabled style={{ ...field, opacity: 0.7 }} />

          <label style={{ display: "block", fontSize: 13, fontWeight: 700, marginBottom: 4 }}>Username</label>
          <input value={currentUser?.username || ""} disabled style={{ ...field, opacity: 0.7 }} />

          <label style={{ display: "block", fontSize: 13, fontWeight: 700, marginBottom: 4 }}>GitHub Username</label>
          <input
            value={githubUsername}
            onChange={(e) => setGithubUsername(e.target.value)}
            placeholder="e.g. johndoe"
            style={field}
          />

          <label style={{ display: "block", fontSize: 13, fontWeight: 700, marginBottom: 4 }}>GitLab Username</label>
          <input
            value={gitlabUsername}
            onChange={(e) => setGitlabUsername(e.target.value)}
            placeholder="e.g. johndoe"
            style={field}
          />

          <label style={{ display: "block", fontSize: 13, fontWeight: 700, marginBottom: 4 }}>Change Password</label>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Leave blank to keep current password"
            style={field}
          />

          {status && <div style={{ color: colors.delivered, fontSize: 13, fontWeight: 650, marginBottom: 12 }}>{status}</div>}
          {error && <div style={{ color: colors.late, fontSize: 13, fontWeight: 650, marginBottom: 12 }}>{error}</div>}

          <button
            type="submit"
            disabled={saving}
            style={{
              background: colors.accent,
              color: colors.onAccent,
              border: "none",
              borderRadius: 10,
              padding: "10px 16px",
              fontWeight: 700,
              fontSize: 13,
              cursor: saving ? "default" : "pointer",
              opacity: saving ? 0.75 : 1,
            }}
          >
            {saving ? "Saving..." : "Save Profile"}
          </button>
        </form>
      </div>
    </div>
  );
}

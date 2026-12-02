import { useMemo, useState } from "react";
import { Shield } from "lucide-react";
import { useTheme } from "../lib/theme";
import { patchUser } from "../lib/auth";
import { roleLabel, roleBadgeColor, isMemberRole } from "../lib/roles";
import { statusOf } from "../lib/utils";
import { formatShortDate } from "../lib/issues";
import { isMaintainer } from "../lib/maintenance";
import { createMaintenance, updateMaintenance } from "../lib/db";

const nameKey = (v) => String(v || "").trim().toLowerCase();

/**
 * Member's maintenance work. Maintenance is per project: a member starts maintenance on a
 * project they worked on, or joins one already under maintenance; several members can share one.
 */
function MyMaintenance({ currentUser, projects, maintenance, onChanged }) {
  const { colors, card } = useTheme();
  const [pick, setPick] = useState("");
  const [note, setNote] = useState("");
  const [editing, setEditing] = useState(null); // { id, note }
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  const mine = maintenance.filter((r) => r.status === "active" && isMaintainer(r, currentUser?.id));

  // The member's projects (from their assigned phases), with delivery progress
  const myProjects = useMemo(() => {
    const ids = new Set((currentUser?.assignedProjectIds || []).map(String));
    const map = new Map();
    for (const p of projects || []) {
      if (!ids.has(String(p.id))) continue;
      const key = nameKey(p.projectName);
      if (!key) continue;
      const g = map.get(key) || { key, name: p.projectName, clientProjectId: p.clientProjectId || "", total: 0, delivered: 0 };
      if (statusOf(p) !== "cancelled") g.total += 1;
      if (statusOf(p) === "delivered") g.delivered += 1;
      map.set(key, g);
    }
    return [...map.values()]
      .map((g) => ({ ...g, record: maintenance.find((r) => r.status === "active" && r.projectKey === g.key) || null }))
      .filter((g) => !(g.record && isMaintainer(g.record, currentUser?.id)))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [projects, maintenance, currentUser]);

  const picked = myProjects.find((g) => g.key === pick) || null;

  async function run(id, fn, okMsg) {
    setBusy(id);
    setError("");
    setStatus("");
    try {
      await fn();
      await onChanged?.();
      setStatus(okMsg);
      return true;
    } catch (err) {
      setError(err.message || "Could not save");
      return false;
    } finally {
      setBusy("");
    }
  }

  async function start() {
    if (!picked) return;
    const ok = await run(
      "start",
      () =>
        picked.record
          ? updateMaintenance(picked.record.id, { join: true })
          : createMaintenance({ projectName: picked.name, clientProjectId: picked.clientProjectId, note }),
      picked.record ? `You joined maintenance on “${picked.name}”` : `Started maintenance on “${picked.name}”`
    );
    if (ok) {
      setPick("");
      setNote("");
    }
  }

  const btn = {
    border: `1px solid ${colors.border}`,
    background: colors.panel2,
    color: colors.text,
    borderRadius: 8,
    padding: "5px 10px",
    fontSize: 12,
    fontWeight: 700,
    cursor: "pointer",
    whiteSpace: "nowrap",
  };
  const input = {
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

  return (
    <div style={{ ...card, padding: "20px 22px", marginBottom: 16 }}>
      <h2 className="disp" style={{ margin: "0 0 4px", fontSize: 19, fontWeight: 800 }}>
        My maintenance
      </h2>
      <div style={{ color: colors.muted, fontSize: 12.5, marginBottom: 14 }}>
        Projects you maintain after delivery. Admins see them on the Maintenance page.
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 16 }}>
        {mine.map((r) => {
          const others = (r.members || []).filter((m) => m.userId !== currentUser?.id).map((m) => m.name);
          const isEditing = editing?.id === r.id;
          return (
            <div key={r.id} style={{ border: `1px solid ${colors.border}`, borderRadius: 12, padding: "10px 12px", background: colors.panel2, display: "flex", flexDirection: "column", gap: 6 }}>
              <div style={{ display: "flex", gap: 10, alignItems: "flex-start", flexWrap: "wrap" }}>
                <div style={{ flex: "1 1 200px", minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: 13.5 }}>{r.projectName}</div>
                  <div style={{ fontSize: 12, color: colors.muted }}>
                    Since {formatShortDate(r.startedAt) || "—"}
                    {others.length ? ` · with ${others.join(", ")}` : ""}
                  </div>
                </div>
                {!isEditing ? (
                  <div style={{ display: "flex", gap: 6 }}>
                    <button type="button" style={btn} onClick={() => setEditing({ id: r.id, note: r.note || "" })}>
                      Edit note
                    </button>
                    <button
                      type="button"
                      style={btn}
                      disabled={busy === r.id}
                      onClick={() => run(r.id, () => updateMaintenance(r.id, { leave: true }), `You left “${r.projectName}”`)}
                    >
                      Leave
                    </button>
                  </div>
                ) : null}
              </div>
              {isEditing ? (
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <input
                    id={`my-maint-note-${r.id}`}
                    autoFocus
                    value={editing.note}
                    maxLength={2000}
                    onChange={(e) => setEditing({ ...editing, note: e.target.value })}
                    style={{ ...input, flex: "1 1 220px" }}
                  />
                  <button
                    type="button"
                    style={{ ...btn, border: "none", background: colors.accent, color: colors.onAccent }}
                    disabled={busy === r.id}
                    onClick={async () => {
                      if (await run(r.id, () => updateMaintenance(r.id, { note: editing.note }), "Note saved")) setEditing(null);
                    }}
                  >
                    Save
                  </button>
                  <button type="button" style={btn} onClick={() => setEditing(null)}>
                    Cancel
                  </button>
                </div>
              ) : r.note ? (
                <div style={{ fontSize: 12.5, whiteSpace: "pre-wrap" }}>{r.note}</div>
              ) : null}
            </div>
          );
        })}
        {!mine.length ? <div style={{ fontSize: 13, color: colors.muted }}>You are not maintaining any project.</div> : null}
      </div>

      <div style={{ fontSize: 12.5, fontWeight: 800, marginBottom: 6 }}>Start or join maintenance</div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <select id="my-maint-project" value={pick} onChange={(e) => setPick(e.target.value)} style={{ ...input, flex: "2 1 240px", cursor: "pointer" }}>
          <option value="">Select one of your projects…</option>
          {myProjects.map((g) => (
            <option key={g.key} value={g.key}>
              {g.name} · {g.delivered}/{g.total} delivered{g.record ? " · in maintenance, join" : ""}
            </option>
          ))}
        </select>
        {!picked?.record ? (
          <input
            id="my-maint-new-note"
            value={note}
            maxLength={2000}
            placeholder="Note (optional)"
            onChange={(e) => setNote(e.target.value)}
            style={{ ...input, flex: "2 1 200px" }}
          />
        ) : null}
        <button
          type="button"
          disabled={!picked || busy === "start"}
          onClick={start}
          style={{ ...btn, border: "none", background: colors.accent, color: colors.onAccent, opacity: picked ? 1 : 0.5, padding: "7px 14px" }}
        >
          {busy === "start" ? "Saving…" : picked?.record ? "Join" : "Start maintenance"}
        </button>
      </div>
      {picked && picked.delivered < picked.total ? (
        <div style={{ fontSize: 12, color: colors.muted, marginTop: 6 }}>
          {picked.total - picked.delivered} phase(s) of this project are not delivered yet.
        </div>
      ) : null}
      {error ? <div style={{ color: colors.late, fontSize: 12.5, marginTop: 8 }}>{error}</div> : null}
      {status ? <div style={{ color: colors.delivered, fontSize: 12.5, marginTop: 8 }}>{status}</div> : null}
    </div>
  );
}

export default function UserProfile({ currentUser, onUpdateUser, projects = [], maintenance = [], onMaintenanceChanged = null }) {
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
        <MyMaintenance currentUser={currentUser} projects={projects} maintenance={maintenance} onChanged={onMaintenanceChanged} />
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

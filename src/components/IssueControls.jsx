import { useState } from "react";
import { AlertTriangle } from "lucide-react";
import { useTheme } from "../lib/theme";
import { formatShortDate as formatDate, issueColor } from "../lib/issues";

export function IssueBadge({ issue, compact = false }) {
  const { colors } = useTheme();
  const tone = issueColor(colors);
  if (!issue?.reason) return null;
  return (
    <span
      title={`Issue: ${issue.reason}`}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 4,
        padding: compact ? "1px 6px" : "3px 9px",
        borderRadius: 9999,
        border: `1px solid ${tone}66`,
        background: `${tone}1a`,
        color: tone,
        fontSize: compact ? 10.5 : 11.5,
        fontWeight: 800,
        whiteSpace: "nowrap",
      }}
    >
      <AlertTriangle size={compact ? 10 : 11} /> Issue
    </span>
  );
}


/**
 * Issue bar on the phase details page. Everyone sees a flagged issue;
 * the super admin (canFlagIssue) flags, edits the reason and resolves.
 */
export function IssueBar({ phase, canFlagIssue, onClassify }) {
  const { colors } = useTheme();
  const issue = phase?.issue?.reason ? phase.issue : null;
  const [issueOpen, setIssueOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function saveIssue(payload) {
    if (payload && !payload.reason.trim()) {
      setError("Give a reason for the issue.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await onClassify(phase.id, { issue: payload });
      setIssueOpen(false);
    } catch (err) {
      setError(err.message || "Could not update");
    } finally {
      setBusy(false);
    }
  }

  const btn = {
    border: `1px solid ${colors.border}`,
    background: colors.panel2,
    color: colors.text,
    borderRadius: 8,
    padding: "6px 12px",
    fontSize: 12,
    fontWeight: 700,
    cursor: "pointer",
    whiteSpace: "nowrap",
  };
  const tone = issueColor(colors);
  if (!issue && !canFlagIssue) return null;

  return (
    <div
      style={{
        background: colors.panel,
        border: `1px solid ${colors.border}`,
        borderRadius: 16,
        padding: "14px 18px",
        marginBottom: 16,
        display: "flex",
        flexWrap: "wrap",
        gap: 16,
        alignItems: "flex-start",
        boxShadow: colors.shadowSoft,
      }}
    >
      {issue || canFlagIssue ? (
        <div style={{ flex: "1 1 280px", minWidth: 0, display: "flex", flexDirection: "column", gap: 6 }}>
          <div style={{ fontSize: 11, fontWeight: 800, textTransform: "uppercase", letterSpacing: 0.6, color: colors.muted }}>Issue</div>
          {issue && !issueOpen ? (
            <div style={{ border: `1px solid ${tone}55`, background: `${tone}12`, borderRadius: 10, padding: "8px 12px", display: "flex", flexDirection: "column", gap: 4 }}>
              <div style={{ display: "flex", gap: 6, alignItems: "center", color: tone, fontWeight: 800, fontSize: 12.5 }}>
                <AlertTriangle size={13} /> Flagged as issue
              </div>
              <div style={{ fontSize: 13, color: colors.text }}>{issue.reason}</div>
              <div style={{ fontSize: 11.5, color: colors.muted }}>
                {formatDate(issue.flaggedAt)}
                {issue.flaggedByName ? ` · by ${issue.flaggedByName}` : ""}
              </div>
              {canFlagIssue ? (
                <div style={{ display: "flex", gap: 6, marginTop: 4 }}>
                  <button type="button" style={btn} disabled={busy} onClick={() => { setReason(issue.reason); setIssueOpen(true); }}>
                    Edit reason
                  </button>
                  <button type="button" style={btn} disabled={busy} onClick={() => saveIssue(null)}>
                    {busy ? "Saving…" : "Resolve"}
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}
          {!issue && !issueOpen && canFlagIssue ? (
            <button type="button" style={{ ...btn, alignSelf: "flex-start", color: tone, borderColor: `${tone}66` }} onClick={() => { setReason(""); setIssueOpen(true); }}>
              <AlertTriangle size={12} style={{ marginRight: 5, verticalAlign: -1 }} />
              Flag as issue
            </button>
          ) : null}
          {issueOpen ? (
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              <input
                autoFocus
                value={reason}
                maxLength={500}
                placeholder="Reason (required)"
                onChange={(e) => setReason(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") saveIssue({ reason });
                  if (e.key === "Escape") setIssueOpen(false);
                }}
                style={{ flex: "1 1 200px", minWidth: 0, background: colors.panel2, border: `1px solid ${colors.border}`, borderRadius: 8, padding: "6px 10px", color: colors.text, fontSize: 12.5, outline: "none" }}
              />
              <button type="button" disabled={busy} onClick={() => saveIssue({ reason })} style={{ ...btn, border: "none", background: colors.accent, color: colors.onAccent }}>
                {busy ? "Saving…" : "Save"}
              </button>
              <button type="button" onClick={() => setIssueOpen(false)} style={btn}>
                Cancel
              </button>
            </div>
          ) : null}
          {error ? <div style={{ color: colors.late, fontSize: 12 }}>{error}</div> : null}
        </div>
      ) : null}
    </div>
  );
}

import { useState } from "react";
import { AlertTriangle } from "lucide-react";
import { useTheme } from "../lib/theme";
import { formatShortDate as formatDate, issueColor, phaseTypeColor, phaseTypeLabel, phaseTypeOf } from "../lib/phaseTypes";

/** Small pill: colored dot + label. Text stays theme text color so it reads in both themes. */
export function TypePill({ type, count, onClick, title }) {
  const { colors } = useTheme();
  const tone = phaseTypeColor(type, colors);
  const Tag = onClick ? "button" : "span";
  return (
    <Tag
      type={onClick ? "button" : undefined}
      onClick={onClick}
      title={title}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        padding: "3px 9px",
        borderRadius: 9999,
        border: `1px solid ${tone}66`,
        background: `${tone}1f`,
        color: colors.text,
        fontSize: 11.5,
        fontWeight: 700,
        whiteSpace: "nowrap",
        cursor: onClick ? "pointer" : "default",
      }}
    >
      <span style={{ width: 7, height: 7, borderRadius: 9999, background: tone, flexShrink: 0 }} />
      {phaseTypeLabel(type)}
      {count != null ? <span style={{ fontVariantNumeric: "tabular-nums" }}>{count}</span> : null}
    </Tag>
  );
}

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
 * Running / Maintenance switch. Choosing Maintenance asks for an optional note first.
 * onChange({ phaseType, maintenanceNote }) must return a promise.
 */
export function PhaseTypeSwitch({ phase, canEdit, onChange, size = "md" }) {
  const { colors } = useTheme();
  const current = phaseTypeOf(phase);
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function apply(payload) {
    setBusy(true);
    setError("");
    try {
      await onChange(payload);
      setNoteOpen(false);
    } catch (err) {
      setError(err.message || "Could not update");
    } finally {
      setBusy(false);
    }
  }

  function pick(type) {
    if (!canEdit || busy || type === current) return;
    if (type === "maintenance") {
      setNote(phase?.maintenance?.note || "");
      setNoteOpen(true);
      return;
    }
    apply({ phaseType: "running" });
  }

  const pad = size === "sm" ? "4px 10px" : "6px 13px";
  const fs = size === "sm" ? 11.5 : 12.5;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 0 }}>
      <div
        role="group"
        aria-label="Phase type"
        style={{
          display: "inline-flex",
          alignSelf: "flex-start",
          border: `1px solid ${colors.border}`,
          borderRadius: 10,
          overflow: "hidden",
          opacity: busy ? 0.6 : 1,
        }}
      >
        {["running", "maintenance"].map((type) => {
          const on = type === current;
          const tone = phaseTypeColor(type, colors);
          return (
            <button
              key={type}
              type="button"
              disabled={!canEdit || busy}
              onClick={() => pick(type)}
              aria-pressed={on}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                padding: pad,
                border: "none",
                background: on ? `${tone}2e` : colors.panel2,
                color: on ? colors.text : colors.muted,
                fontWeight: on ? 800 : 600,
                fontSize: fs,
                cursor: canEdit && !on ? "pointer" : "default",
              }}
            >
              <span style={{ width: 7, height: 7, borderRadius: 9999, background: on ? tone : colors.border }} />
              {phaseTypeLabel(type)}
            </button>
          );
        })}
      </div>

      {noteOpen ? (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          <input
            autoFocus
            value={note}
            maxLength={500}
            placeholder="What is the maintenance for? (optional)"
            onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") apply({ phaseType: "maintenance", maintenanceNote: note });
              if (e.key === "Escape") setNoteOpen(false);
            }}
            style={{
              flex: "1 1 220px",
              minWidth: 0,
              background: colors.panel2,
              border: `1px solid ${colors.border}`,
              borderRadius: 8,
              padding: "6px 10px",
              color: colors.text,
              fontSize: 12.5,
              outline: "none",
            }}
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => apply({ phaseType: "maintenance", maintenanceNote: note })}
            style={{ border: "none", background: colors.accent, color: colors.onAccent, borderRadius: 8, padding: "6px 12px", fontWeight: 700, fontSize: 12, cursor: "pointer" }}
          >
            {busy ? "Saving…" : "Move to Maintenance"}
          </button>
          <button
            type="button"
            onClick={() => setNoteOpen(false)}
            style={{ border: `1px solid ${colors.border}`, background: colors.panel2, color: colors.text, borderRadius: 8, padding: "6px 10px", fontWeight: 600, fontSize: 12, cursor: "pointer" }}
          >
            Cancel
          </button>
        </div>
      ) : null}
      {error ? <div style={{ color: colors.late, fontSize: 12 }}>{error}</div> : null}
    </div>
  );
}

/**
 * Bar on the phase details page: phase type (switch or pill) + issue flag.
 * canEditType: assigned member or super admin. canFlagIssue: super admin.
 */
export function PhaseClassificationBar({ phase, canEditType, canFlagIssue, onClassify }) {
  const { colors } = useTheme();
  const type = phaseTypeOf(phase);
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
      <div style={{ flex: "1 1 280px", minWidth: 0, display: "flex", flexDirection: "column", gap: 6 }}>
        <div style={{ fontSize: 11, fontWeight: 800, textTransform: "uppercase", letterSpacing: 0.6, color: colors.muted }}>Phase type</div>
        {canEditType ? (
          <PhaseTypeSwitch phase={phase} canEdit onChange={(payload) => onClassify(phase.id, payload)} />
        ) : (
          <TypePill type={type} />
        )}
        {type === "maintenance" ? (
          <div style={{ fontSize: 12.5, color: colors.muted }}>
            Since {formatDate(phase.maintenance?.startedAt) || "—"}
            {phase.maintenance?.setByName ? ` · by ${phase.maintenance.setByName}` : ""}
            {phase.maintenance?.note ? (
              <span style={{ color: colors.text }}> · {phase.maintenance.note}</span>
            ) : null}
          </div>
        ) : null}
      </div>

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

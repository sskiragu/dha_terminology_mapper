"use client";

import { useEffect, useState } from "react";

type Mapping = {
  id: string;
  department: string;
  careCode: string;
  careDescription: string;
  termId: number;
  standardSystem: string;
  standardCode: string;
  standardDisplay: string;
  status: string;
  approvedBy?: { displayName: string } | null;
  approvedAt?: string | null;
  appliedAt?: string | null;
  appliedBy?: string | null;
};

type ResetPreview = {
  workflowId: string;
  department: string;
  careCode: string;
  termId: number;
  affectedRows: number;
  restoreNullRows: number;
  restoreExistingRows: number;
  eligible: boolean;
};

function when(v?: string | null) {
  if (!v) return "—";
  return new Date(v).toLocaleString();
}

export default function ApplyApprovedTable({
  canApply,
  canReview,
  canReset,
}: {
  canApply: boolean;
  canReview: boolean;
  canReset: boolean;
}) {
  const [rows, setRows] = useState<Mapping[]>([]);
  const [message, setMessage] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [returningId, setReturningId] = useState<string | null>(null);
  const [returnReason, setReturnReason] = useState("");
  const [applied, setApplied] = useState<Mapping[]>([]);
  const [resettingId, setResettingId] = useState<string | null>(null);
  const [resetPreview, setResetPreview] = useState<ResetPreview | null>(null);
  const [resetReason, setResetReason] = useState("");
  const [resetConfirmation, setResetConfirmation] = useState("");
  const [resetError, setResetError] = useState("");

  async function load() {
    setMessage("");
    const r = await fetch("/api/mappings?status=APPROVED", { cache: "no-store" });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      setMessage(j.error || "Failed to load approved mappings");
      setRows([]);
      return;
    }
    setRows(j);
    if (canReset) {
      const appliedRes = await fetch("/api/mappings?status=APPLIED", { cache: "no-store" });
      const appliedJson = await appliedRes.json().catch(() => ({}));
      if (!appliedRes.ok) {
        setMessage(appliedJson.error || "Unable to load previously applied mappings");
        setApplied([]);
      } else {
        setApplied(Array.isArray(appliedJson) ? appliedJson : []);
      }
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function apply(row: Mapping) {
    const target =
      row.department === "PHARMACY"
        ? "QUEST.PR_PRODUCT.TERM_ID"
        : "CARE.ORG_INS_PROCEDURE.TERM_ID";

    if (!confirm(
      `Apply TERM_ID ${row.termId} to Care2000 record ${row.careCode}?\n\n` +
      `This will update ${target} and mark workflow ${row.id} as APPLIED.`
    )) return;

    setBusyId(row.id);
    setMessage("");
    try {
      const r = await fetch(`/api/mappings/${row.id}/apply`, { method: "POST" });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        setMessage(j.error || "Apply failed");
        return;
      }
      setMessage(
        `Applied TERM_ID ${j.termId} to ${j.careCode} successfully` +
        (j.appliedRows ? ` across ${j.appliedRows} Care row(s).` : ".")
      );
      await load();
    } finally {
      setBusyId(null);
    }
  }

  async function returnForCorrection(row: Mapping) {
    const reason = returnReason.trim();
    if (reason.length < 3) {
      setMessage("Enter a clear correction reason before returning the mapping.");
      return;
    }

    setBusyId(row.id);
    setMessage("");
    try {
      const r = await fetch(`/api/mappings/${row.id}/revoke-approval`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reason }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        setMessage(j.error || "Return for correction failed");
        return;
      }
      setReturningId(null);
      setReturnReason("");
      setMessage(
        `Returned ${j.careCode} for correction. It can now be corrected and resubmitted for approval.`
      );
      await load();
    } finally {
      setBusyId(null);
    }
  }


  async function inspectReset(row: Mapping) {
    setResettingId(row.id);
    setResetPreview(null);
    setResetReason("");
    setResetConfirmation("");
    setResetError("");
    try {
      const response = await fetch(`/api/mappings/${row.id}/reset`, { cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setResetError(data.error || "This applied mapping cannot be reset automatically.");
        return;
      }
      setResetPreview(data as ResetPreview);
    } catch {
      setResetError("Could not verify the Care2000 values. No changes made.");
    } finally {
      setResettingId(null);
    }
  }

  async function confirmReset(row: Mapping) {
    if (!resetPreview || resetPreview.workflowId !== row.id) return;
    if (resetReason.trim().length < 10) {
      setResetError("Provide a detailed reason (at least 10 characters).");
      return;
    }
    if (resetConfirmation !== `RESET ${row.careCode}`) {
      setResetError(`Type RESET ${row.careCode} exactly to confirm.`);
      return;
    }
    if (!window.confirm(
      `Restore previous TERM_ID values for Care2000 record ${row.careCode}?\n\n` +
      `This will update ${resetPreview.affectedRows} Care row(s) and return the workflow for correction.\n` +
      "This operation is recorded and cannot be silently discarded."
    )) return;

    setResettingId(row.id);
    setResetError("");
    try {
      const response = await fetch(`/api/mappings/${row.id}/reset`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          reason: resetReason.trim(),
          confirmation: resetConfirmation,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setResetError(data.error || "Reset failed. No changes should be assumed.");
        return;
      }
      setResetPreview(null);
      setResetReason("");
      setResetConfirmation("");
      await load();
      setMessage(
        `Previous TERM_ID values restored for ${row.careCode} across ${data.restoredRows} Care row(s). ` +
        "Workflow returned for correction."
      );
    } catch {
      setResetError("Reset response was not received. Recheck the mapping status before retrying.");
    } finally {
      setResettingId(null);
    }
  }

  return (
    <div className="space-y-4">
      <section className="hero-panel">
        <div>
          <div className="eyebrow">Approved mapping control</div>
          <h1 className="page-title">Approved mappings</h1>
          <p className="page-subtitle">
            Department reviewers can return an approved mapping for correction before write-back.
            Authorized integration users can apply verified mappings to the corresponding Care
            <b> TERM_ID</b> field.
          </p>
        </div>
        <span className="status-pill bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200">
          {rows.length} APPROVED
        </span>
      </section>

      {message && <div className="notice">{message}</div>}

      <section className="card overflow-hidden">
        <div className="card-header">
          <div>
            <h2 className="section-title">Approved and awaiting final action</h2>
            <p className="section-copy">
              A different existing Care TERM_ID is never overwritten automatically.
            </p>
          </div>
          <button onClick={load} className="btn-secondary">Refresh</button>
        </div>

        <div className="overflow-auto">
          <table className="data-table">
            <thead>
              <tr>
                <th>Care record</th>
                <th>Department</th>
                <th>Approved mapping</th>
                <th>Approved by</th>
                <th>Final action</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(row => (
                <tr key={row.id}>
                  <td>
                    <div className="font-semibold text-slate-900">{row.careCode}</div>
                    <div className="text-xs text-slate-500 mt-1">{row.careDescription}</div>
                  </td>
                  <td>{row.department}</td>
                  <td>
                    <div className="font-semibold">TERM_ID {row.termId}</div>
                    <div className="text-xs text-slate-500">
                      {row.standardSystem} · {row.standardCode}
                    </div>
                    <div className="text-xs mt-1">{row.standardDisplay}</div>
                  </td>
                  <td>
                    <div>{row.approvedBy?.displayName || "—"}</div>
                    <div className="text-xs text-slate-500 mt-1">{when(row.approvedAt)}</div>
                  </td>
                  <td className="min-w-[250px]">
                    <div className="flex flex-wrap gap-2">
                      {canApply && (
                        <button
                          className="btn-primary"
                          disabled={busyId !== null}
                          onClick={() => apply(row)}
                        >
                          {busyId === row.id ? "Working…" : "Apply to Care"}
                        </button>
                      )}
                      {canReview && (
                        <button
                          className="btn-secondary"
                          disabled={busyId !== null}
                          onClick={() => {
                            setReturningId(returningId === row.id ? null : row.id);
                            setReturnReason("");
                            setMessage("");
                          }}
                        >
                          Return for correction
                        </button>
                      )}
                    </div>

                    {canReview && returningId === row.id && (
                      <div className="mt-3 p-3 rounded-xl border border-amber-200 bg-amber-50/60">
                        <label className="field-label">
                          Correction reason
                          <textarea
                            className="input mt-1 min-h-20"
                            value={returnReason}
                            onChange={e => setReturnReason(e.target.value)}
                            placeholder="Explain what must be corrected before this mapping can be approved again."
                            maxLength={1000}
                            autoFocus
                          />
                        </label>
                        <div className="flex gap-2 mt-2">
                          <button
                            className="btn-secondary"
                            disabled={busyId !== null}
                            onClick={() => returnForCorrection(row)}
                          >
                            {busyId === row.id ? "Returning…" : "Confirm return"}
                          </button>
                          <button
                            className="btn-danger-ghost"
                            disabled={busyId !== null}
                            onClick={() => {
                              setReturningId(null);
                              setReturnReason("");
                            }}
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          {rows.length === 0 && (
            <div className="empty-state">
              <div className="font-semibold text-slate-600">No approved mappings waiting</div>
              <div className="text-xs mt-1">
                Newly approved mappings will appear here until they are applied or returned for correction.
              </div>
            </div>
          )}
        </div>
      </section>

      {canReset && (
        <section className="card overflow-hidden">
          <div className="card-header">
            <div>
              <h2 className="section-title">Applied to Care2000 — controlled reset</h2>
              <p className="section-copy">
                Reset restores exactly the original TERM_ID of each affected Care row,
                only when an apply snapshot exists and the values have not changed.
                Historical applies without snapshots require DBA review.
              </p>
            </div>
            <button className="btn-secondary" onClick={load}>Refresh</button>
          </div>

          <div className="overflow-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Care record</th>
                  <th>Department</th>
                  <th>Applied terminology</th>
                  <th>Applied by / at</th>
                  <th>Reset control</th>
                </tr>
              </thead>
              <tbody>
                {applied.map(row => (
                  <tr key={row.id}>
                    <td>
                      <div className="font-semibold">{row.careCode}</div>
                      <div className="text-xs text-slate-500">{row.careDescription}</div>
                    </td>
                    <td>{row.department}</td>
                    <td>
                      <b>TERM_ID {row.termId}</b>
                      <div className="text-xs">{row.standardSystem} · {row.standardCode}</div>
                      <div className="text-xs">{row.standardDisplay}</div>
                    </td>
                    <td>
                      <div>{row.appliedBy || "—"}</div>
                      <div className="text-xs text-slate-500">{when(row.appliedAt)}</div>
                    </td>
                    <td className="min-w-[310px]">
                      <button
                        className="btn-secondary"
                        disabled={resettingId !== null}
                        onClick={() => inspectReset(row)}
                      >
                        {resettingId === row.id ? "Checking…" : "Review reset"}
                      </button>
                      {resettingId === row.id && !resetPreview && (
                        <div className="text-xs mt-2">Checking current Care row values…</div>
                      )}
                      {resetPreview?.workflowId === row.id && (
                        <div className="mt-3 p-3 rounded-xl border border-amber-200 bg-amber-50/60 space-y-2">
                          <div className="text-sm font-semibold">
                            Restore {resetPreview.affectedRows} Care row(s)
                          </div>
                          <div className="text-xs">
                            {resetPreview.restoreNullRows} back to empty TERM_ID;
                            {" "}{resetPreview.restoreExistingRows} back to previous assigned TERM_ID.
                          </div>
                          <label className="field-label">
                            Mandatory reset reason
                            <textarea
                              className="input mt-1 min-h-20"
                              value={resetReason}
                              onChange={e => setResetReason(e.target.value)}
                              maxLength={1000}
                              placeholder="Explain why the applied mapping must be reversed."
                            />
                          </label>
                          <label className="field-label">
                            Type RESET {row.careCode}
                            <input
                              className="input mt-1"
                              value={resetConfirmation}
                              onChange={e => setResetConfirmation(e.target.value)}
                              autoComplete="off"
                              placeholder={`RESET ${row.careCode}`}
                            />
                          </label>
                          <button
                            className="btn-danger-ghost"
                            disabled={resettingId !== null || resetReason.trim().length < 10 ||
                              resetConfirmation !== `RESET ${row.careCode}`}
                            onClick={() => confirmReset(row)}
                          >
                            Restore previous values
                          </button>
                        </div>
                      )}
                      {resetError && resettingId === null && (
                        <p className="text-xs text-rose-700 mt-2" role="alert">{resetError}</p>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {applied.length === 0 && (
              <div className="empty-state">No applied mappings to reset.</div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
